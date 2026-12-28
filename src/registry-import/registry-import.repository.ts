import { Injectable } from '@nestjs/common';
import { Prisma, RegistryImport, RegistryImportStatus } from '@prisma/client';
import {
  REGISTRY_IMPORT_ADMISSION_TRANSACTION_OPTIONS,
  REGISTRY_IMPORT_INSERT_BATCH_SIZE,
  REGISTRY_IMPORT_MAPPING_EXPIRY_BATCH_SIZE,
  REGISTRY_IMPORT_PERSISTENCE_TRANSACTION_OPTIONS,
  REGISTRY_IMPORT_RECONCILIATION_TRANSACTION_OPTIONS,
} from './constants/registry-import.constants';
import { PrismaService } from '../prisma/prisma.service';

export type CreateRegistryImportInput = {
  userId: string;
  originalFileName: string;
  contentHash: string;
  fileSizeBytes: bigint;
  status: RegistryImportStatus;
  rowCount?: number;
  errorMessage?: string | null;
  failureCode?: string | null;
  dictionaryVersion?: string | null;
  startedAt?: Date | null;
  finishedAt?: Date | null;
};

export type ListRegistryRecordsParams = {
  userId: string;
  where: Prisma.RegistryRecordWhereInput;
  skip: number;
  take: number;
  orderBy: Prisma.RegistryRecordOrderByWithRelationInput;
};

export type ListRegistryImportsParams = {
  userId: string;
  where: Prisma.RegistryImportWhereInput;
  skip: number;
  take: number;
};

@Injectable()
export class RegistryImportRepository {
  constructor(private readonly prisma: PrismaService) {}

  findOwnedImportById(importId: string, userId: string) {
    return this.prisma.registryImport.findFirst({
      where: { id: importId, userId },
    });
  }

  async createImportWithPayloadUnlessDuplicate(
    data: CreateRegistryImportInput,
    content?: Buffer,
  ): Promise<{ record: RegistryImport; duplicate: boolean }> {
    return this.prisma.$transaction(async (tx) => {
      await this.lockFileAdmission(tx, data.userId, data.contentHash);
      const now = new Date();
      const expiredMappings = await tx.registryImport.findMany({
        where: {
          userId: data.userId,
          contentHash: data.contentHash,
          status: RegistryImportStatus.awaiting_mapping,
          mappingExpiresAt: { lte: now },
        },
        select: { id: true },
      });
      for (const item of expiredMappings)
        await this.expireMappingInTransaction(tx, item.id, now);

      const duplicate = await tx.registryImport.findFirst({
        where: {
          userId: data.userId,
          contentHash: data.contentHash,
          OR: [
            { status: { not: RegistryImportStatus.failed } },
            {
              status: RegistryImportStatus.failed,
              failureCode: null,
            },
            {
              status: RegistryImportStatus.failed,
              failureCode: {
                notIn: [
                  'MAPPING_EXPIRED',
                  'DUPLICATE_FILE',
                  'PAYLOAD_UNAVAILABLE',
                ],
              },
            },
          ],
        },
        select: { id: true },
      });

      if (duplicate) {
        const record = await tx.registryImport.create({
          data: {
            ...data,
            status: RegistryImportStatus.failed,
            errorMessage: 'This file has already been uploaded.',
            failureCode: 'DUPLICATE_FILE',
            finishedAt: new Date(),
          },
        });
        return { record, duplicate: true };
      }

      const record = await tx.registryImport.create({ data });
      if (content) {
        await tx.registryImportPayload.create({
          data: { importId: record.id, content: Uint8Array.from(content) },
          select: { importId: true },
        });
      }
      return { record, duplicate: false };
    }, REGISTRY_IMPORT_ADMISSION_TRANSACTION_OPTIONS);
  }

  createImport(data: CreateRegistryImportInput) {
    return this.prisma.registryImport.create({ data });
  }

  getOwnedImportForMapping(importId: string, userId: string) {
    return this.prisma.registryImport.findFirst({
      where: { id: importId, userId },
    });
  }

  getPayload(importId: string) {
    return this.prisma.registryImportPayload.findUnique({
      where: { importId },
      select: { content: true },
    });
  }

  deletePayload(importId: string) {
    return this.prisma.registryImportPayload.deleteMany({
      where: { importId },
    });
  }

  createManyRecords(data: Prisma.RegistryRecordCreateManyInput[]) {
    return this.prisma.registryRecord.createMany({
      data,
      skipDuplicates: true,
    });
  }

  async reconcileCanonicalRecords(
    userId: string,
    operationFingerprints: string[],
  ): Promise<void> {
    if (operationFingerprints.length === 0) return;
    await this.prisma.$transaction(
      (tx) =>
        this.reconcileCanonicalRecordsInTransaction(
          tx,
          userId,
          operationFingerprints,
        ),
      REGISTRY_IMPORT_RECONCILIATION_TRANSACTION_OPTIONS,
    );
  }

  private async reconcileCanonicalRecordsInTransaction(
    tx: Prisma.TransactionClient,
    userId: string,
    operationFingerprints: string[],
    currentImportId?: string,
    canonicalLockAlreadyHeld = false,
  ): Promise<void> {
    if (operationFingerprints.length === 0) return;
    if (!canonicalLockAlreadyHeld) {
      await this.lockCanonicalReconciliation(tx, userId);
    }
    const currentImportPredicate = currentImportId
      ? Prisma.sql`OR candidate_import."id" = ${currentImportId}`
      : Prisma.empty;
    for (
      let offset = 0;
      offset < operationFingerprints.length;
      offset += REGISTRY_IMPORT_INSERT_BATCH_SIZE
    ) {
      const fingerprintBatch = operationFingerprints.slice(
        offset,
        offset + REGISTRY_IMPORT_INSERT_BATCH_SIZE,
      );
      await tx.$executeRaw`
        WITH import_groups AS (
          SELECT DISTINCT ON (
            candidate_record."userId",
            candidate_record."operation_fingerprint",
            candidate_record."importId"
          )
            candidate_record."userId",
            candidate_record."operation_fingerprint",
            candidate_record."importId",
            candidate_record."created_at" AS first_record_created_at,
            candidate_record."id" AS first_record_id
          FROM "RegistryRecord" AS candidate_record
          INNER JOIN "RegistryImport" AS candidate_import
            ON candidate_import."id" = candidate_record."importId"
          WHERE candidate_record."userId" = ${userId}
            AND candidate_record."operation_fingerprint" IN (${Prisma.join(fingerprintBatch)})
            AND (
              candidate_import."status"::text = ${RegistryImportStatus.completed}
              ${currentImportPredicate}
            )
          ORDER BY
            candidate_record."userId",
            candidate_record."operation_fingerprint",
            candidate_record."importId",
            candidate_record."created_at" ASC,
            candidate_record."id" ASC
        ), ranked_imports AS (
          SELECT
            import_groups."userId",
            import_groups."operation_fingerprint",
            import_groups."importId",
            ROW_NUMBER() OVER (
              PARTITION BY import_groups."userId", import_groups."operation_fingerprint"
              ORDER BY
                import_groups.first_record_created_at ASC,
                import_groups.first_record_id ASC,
                import_groups."importId" ASC
            ) AS import_rank
          FROM import_groups
        )
        UPDATE "RegistryRecord" AS record
        SET "is_canonical" = ranked_imports.import_rank = 1
        FROM ranked_imports
        WHERE record."userId" = ranked_imports."userId"
          AND record."operation_fingerprint" = ranked_imports."operation_fingerprint"
          AND record."importId" = ranked_imports."importId"
      `;
      await tx.$executeRaw`
        WITH import_groups AS (
          SELECT DISTINCT ON (
            candidate_record."userId",
            candidate_record."operation_fingerprint",
            candidate_record."importId"
          )
            candidate_record."userId",
            candidate_record."operation_fingerprint",
            candidate_record."importId",
            candidate_record."created_at" AS first_record_created_at,
            candidate_record."id" AS first_record_id
          FROM "RegistryRecord" AS candidate_record
          INNER JOIN "RegistryImport" AS candidate_import
            ON candidate_import."id" = candidate_record."importId"
          WHERE candidate_record."userId" = ${userId}
            AND candidate_record."operation_fingerprint" IN (${Prisma.join(fingerprintBatch)})
            AND (
              candidate_import."status"::text = ${RegistryImportStatus.completed}
              ${currentImportPredicate}
            )
          ORDER BY
            candidate_record."userId",
            candidate_record."operation_fingerprint",
            candidate_record."importId",
            candidate_record."created_at" ASC,
            candidate_record."id" ASC
        ), ranked_imports AS (
          SELECT
            import_groups."userId",
            import_groups."operation_fingerprint",
            import_groups."importId",
            ROW_NUMBER() OVER (
              PARTITION BY import_groups."userId", import_groups."operation_fingerprint"
              ORDER BY
                import_groups.first_record_created_at ASC,
                import_groups.first_record_id ASC,
                import_groups."importId" ASC
            ) AS import_rank
          FROM import_groups
        )
        DELETE FROM "RegistryRecord" AS record
        USING ranked_imports
        WHERE ranked_imports.import_rank > 1
          AND record."userId" = ranked_imports."userId"
          AND record."operation_fingerprint" = ranked_imports."operation_fingerprint"
          AND record."importId" = ranked_imports."importId"
      `;
    }
  }

  async claimProcessing(
    importId: string,
    userId: string,
    revision: number,
    attemptId: string,
  ): Promise<boolean> {
    const result = await this.prisma.registryImport.updateMany({
      where: {
        id: importId,
        userId,
        mappingRevision: revision,
        status: {
          in: [RegistryImportStatus.queued, RegistryImportStatus.processing],
        },
      },
      data: {
        status: RegistryImportStatus.processing,
        processingAttemptId: attemptId,
        startedAt: new Date(),
        errorMessage: null,
        failureCode: null,
      },
    });
    return result.count === 1;
  }

  async prepareProcessingAttemptForDictionaryVersion(
    importId: string,
    userId: string,
    attemptId: string,
    dictionaryVersion: string,
    assignments?: Prisma.InputJsonValue,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{
          status: RegistryImportStatus;
          processing_attempt_id: string | null;
          dictionary_version: string | null;
        }>
      >`
        SELECT "status", "processing_attempt_id", "dictionary_version"
        FROM "RegistryImport"
        WHERE "id" = ${importId} AND "userId" = ${userId}
        FOR UPDATE
      `;
      const row = rows[0];
      if (
        row?.status !== RegistryImportStatus.processing ||
        row.processing_attempt_id !== attemptId
      )
        return false;
      if (row.dictionary_version === dictionaryVersion) return true;

      // Rows left by a pre-v2 attempt are partial and must not mix fingerprint versions.
      await tx.registryRecord.deleteMany({ where: { importId } });
      await tx.registryImport.update({
        where: { id: importId },
        data: {
          dictionaryVersion,
          ...(assignments === undefined ? {} : { assignments }),
        },
      });
      return true;
    }, REGISTRY_IMPORT_PERSISTENCE_TRANSACTION_OPTIONS);
  }

  async saveMappingAnalysis(
    importId: string,
    attemptId: string,
    data: {
      sourceHeaders: Prisma.InputJsonValue;
      sourceEncoding: string | null;
      sheetName: string;
      previewRows: Prisma.InputJsonValue;
      assignments: Prisma.InputJsonValue;
      reviewRequiredFields: Prisma.InputJsonValue;
      unresolvedRequiredFields: Prisma.InputJsonValue;
      reviewOptionalFields: Prisma.InputJsonValue;
      unresolvedOptionalFields: Prisma.InputJsonValue;
      optionalCandidateSourceColumnIndices: Prisma.InputJsonValue;
      needsReview: boolean;
      mappingStartedAt: Date;
      expiresAt: Date;
      dictionaryVersion: string;
    },
  ): Promise<boolean> {
    const result = await this.prisma.registryImport.updateMany({
      where: {
        id: importId,
        status: RegistryImportStatus.processing,
        processingAttemptId: attemptId,
      },
      data: {
        sourceHeaders: data.sourceHeaders,
        sourceEncoding: data.sourceEncoding,
        sheetName: data.sheetName,
        previewRows: data.previewRows,
        assignments: data.assignments,
        reviewRequiredFields: data.reviewRequiredFields,
        unresolvedRequiredFields: data.unresolvedRequiredFields,
        reviewOptionalFields: data.reviewOptionalFields,
        unresolvedOptionalFields: data.unresolvedOptionalFields,
        optionalCandidateSourceColumnIndices:
          data.optionalCandidateSourceColumnIndices,
        dictionaryVersion: data.dictionaryVersion,
        ...(data.needsReview
          ? {
              status: RegistryImportStatus.awaiting_mapping,
              mappingStartedAt: data.mappingStartedAt,
              mappingExpiresAt: data.expiresAt,
              processingAttemptId: null,
            }
          : {}),
      },
    });
    return result.count === 1;
  }

  async updateConfirmedMapping(
    importId: string,
    userId: string,
    revision: number,
    assignments: Prisma.InputJsonValue,
  ): Promise<'updated' | 'expired' | 'conflict' | 'missing'> {
    return this.prisma.$transaction(async (tx) => {
      const importMetadata = await tx.registryImport.findFirst({
        where: { id: importId, userId },
        select: { contentHash: true },
      });
      if (!importMetadata) return 'missing';
      await this.lockFileAdmission(tx, userId, importMetadata.contentHash);
      const rows = await tx.$queryRaw<
        Array<{
          id: string;
          status: RegistryImportStatus;
          mapping_revision: number;
          mapping_expires_at: Date | null;
          failure_code: string | null;
        }>
      >`
        SELECT "id", "status", "mapping_revision", "mapping_expires_at", "failure_code"
        FROM "RegistryImport" WHERE "id" = ${importId} AND "userId" = ${userId}
        FOR UPDATE
      `;
      const row = rows[0];
      if (!row) return 'missing';
      if (
        row.status === RegistryImportStatus.failed &&
        row.failure_code === 'MAPPING_EXPIRED'
      )
        return 'expired';
      if (
        row.status !== RegistryImportStatus.awaiting_mapping ||
        row.mapping_revision !== revision
      )
        return 'conflict';
      const now = new Date();
      if (!row.mapping_expires_at || row.mapping_expires_at <= now) {
        await tx.registryImport.update({
          where: { id: importId },
          data: {
            status: RegistryImportStatus.failed,
            failureCode: 'MAPPING_EXPIRED',
            errorMessage: 'Column mapping expired. Upload the file again.',
            finishedAt: now,
            processingAttemptId: null,
            ...this.clearedMappingData(),
          },
        });
        await tx.registryImportPayload.deleteMany({ where: { importId } });
        return 'expired';
      }
      await tx.registryImport.update({
        where: { id: importId },
        data: {
          status: RegistryImportStatus.queued,
          mappingRevision: { increment: 1 },
          assignments,
          mappingStartedAt: null,
          mappingExpiresAt: null,
          processingAttemptId: null,
          errorMessage: null,
          failureCode: null,
          finishedAt: null,
        },
      });
      return 'updated';
    }, REGISTRY_IMPORT_ADMISSION_TRANSACTION_OPTIONS);
  }

  async refreshAwaitingMappingPolicy(
    importId: string,
    userId: string,
    revision: number,
    data: {
      assignments: Prisma.InputJsonValue;
      reviewRequiredFields: Prisma.InputJsonValue;
      unresolvedRequiredFields: Prisma.InputJsonValue;
      dictionaryVersion: string;
    },
  ): Promise<'refreshed' | 'current' | 'expired' | 'conflict' | 'missing'> {
    return this.prisma.$transaction(async (tx) => {
      const importMetadata = await tx.registryImport.findFirst({
        where: { id: importId, userId },
        select: { contentHash: true },
      });
      if (!importMetadata) return 'missing';
      await this.lockFileAdmission(tx, userId, importMetadata.contentHash);
      const rows = await tx.$queryRaw<
        Array<{
          status: RegistryImportStatus;
          mapping_revision: number;
          mapping_expires_at: Date | null;
          dictionary_version: string | null;
          failure_code: string | null;
        }>
      >`
        SELECT "status", "mapping_revision", "mapping_expires_at", "dictionary_version", "failure_code"
        FROM "RegistryImport"
        WHERE "id" = ${importId} AND "userId" = ${userId}
        FOR UPDATE
      `;
      const row = rows[0];
      if (!row) return 'missing';
      if (
        row.status === RegistryImportStatus.failed &&
        row.failure_code === 'MAPPING_EXPIRED'
      )
        return 'expired';
      if (row.status !== RegistryImportStatus.awaiting_mapping)
        return 'conflict';
      if (row.dictionary_version === data.dictionaryVersion) return 'current';
      if (row.mapping_revision !== revision) return 'conflict';

      const now = new Date();
      if (!row.mapping_expires_at || row.mapping_expires_at <= now) {
        await this.expireMappingInTransaction(tx, importId, now);
        return 'expired';
      }

      await tx.registryImport.update({
        where: { id: importId },
        data: {
          mappingRevision: { increment: 1 },
          dictionaryVersion: data.dictionaryVersion,
          assignments: data.assignments,
          reviewRequiredFields: data.reviewRequiredFields,
          unresolvedRequiredFields: data.unresolvedRequiredFields,
          reviewOptionalFields: [],
          unresolvedOptionalFields: [],
        },
      });
      return 'refreshed';
    }, REGISTRY_IMPORT_ADMISSION_TRANSACTION_OPTIONS);
  }

  async createRecordsForAttempt(
    importId: string,
    attemptId: string,
    data: Prisma.RegistryRecordCreateManyInput[],
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{
          processing_attempt_id: string | null;
          status: RegistryImportStatus;
        }>
      >`
        SELECT "processing_attempt_id", "status" FROM "RegistryImport"
        WHERE "id" = ${importId} FOR UPDATE
      `;
      if (
        rows[0]?.processing_attempt_id !== attemptId ||
        rows[0]?.status !== RegistryImportStatus.processing
      )
        return false;
      if (data.length)
        await tx.registryRecord.createMany({ data, skipDuplicates: true });
      return true;
    }, REGISTRY_IMPORT_PERSISTENCE_TRANSACTION_OPTIONS);
  }

  async finalizeAttempt(
    importId: string,
    userId: string,
    attemptId: string,
    rowCount: number,
    operationFingerprints: string[],
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{
          processing_attempt_id: string | null;
          status: RegistryImportStatus;
        }>
      >`
        SELECT "processing_attempt_id", "status" FROM "RegistryImport"
        WHERE "id" = ${importId} AND "userId" = ${userId} FOR UPDATE
      `;
      if (
        rows[0]?.processing_attempt_id !== attemptId ||
        rows[0]?.status !== RegistryImportStatus.processing
      )
        return false;
      await this.reconcileCanonicalRecordsInTransaction(
        tx,
        userId,
        operationFingerprints,
        importId,
      );
      await tx.registryImport.update({
        where: { id: importId },
        data: {
          status: RegistryImportStatus.completed,
          rowCount,
          finishedAt: new Date(),
          errorMessage: null,
          failureCode: null,
          processingAttemptId: null,
          ...this.clearedMappingData(),
        },
      });
      await tx.registryImportPayload.deleteMany({ where: { importId } });
      return true;
    }, REGISTRY_IMPORT_RECONCILIATION_TRANSACTION_OPTIONS);
  }

  async failAttempt(
    importId: string,
    attemptId: string,
    errorMessage: string,
    failureCode = 'IMPORT_FAILED',
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{
          processing_attempt_id: string | null;
          status: RegistryImportStatus;
          userId: string;
        }>
      >`
        SELECT "processing_attempt_id", "status", "userId" FROM "RegistryImport" WHERE "id" = ${importId} FOR UPDATE
      `;
      if (
        rows[0]?.processing_attempt_id !== attemptId ||
        rows[0]?.status !== RegistryImportStatus.processing
      )
        return false;
      const fingerprints = await tx.registryRecord.findMany({
        where: { importId },
        select: { operationFingerprint: true },
        distinct: ['operationFingerprint'],
      });
      const operationFingerprints = fingerprints.map(
        (item) => item.operationFingerprint,
      );
      await this.lockCanonicalReconciliation(tx, rows[0].userId);
      await tx.registryRecord.deleteMany({ where: { importId } });
      await this.reconcileCanonicalRecordsInTransaction(
        tx,
        rows[0].userId,
        operationFingerprints,
        undefined,
        true,
      );
      await tx.registryImport.update({
        where: { id: importId },
        data: {
          status: RegistryImportStatus.failed,
          finishedAt: new Date(),
          errorMessage,
          failureCode,
          processingAttemptId: null,
          ...this.clearedMappingData(),
        },
      });
      await tx.registryImportPayload.deleteMany({ where: { importId } });
      return true;
    }, REGISTRY_IMPORT_RECONCILIATION_TRANSACTION_OPTIONS);
  }

  async expireMapping(importId: string, now: Date): Promise<boolean> {
    return this.prisma.$transaction(
      (tx) => this.expireMappingInTransaction(tx, importId, now),
      REGISTRY_IMPORT_PERSISTENCE_TRANSACTION_OPTIONS,
    );
  }

  private async expireMappingInTransaction(
    tx: Prisma.TransactionClient,
    importId: string,
    now: Date,
  ): Promise<boolean> {
    const result = await tx.registryImport.updateMany({
      where: {
        id: importId,
        status: RegistryImportStatus.awaiting_mapping,
        mappingExpiresAt: { lte: now },
      },
      data: {
        status: RegistryImportStatus.failed,
        failureCode: 'MAPPING_EXPIRED',
        errorMessage: 'Column mapping expired. Upload the file again.',
        finishedAt: now,
        ...this.clearedMappingData(),
      },
    });
    if (!result.count) return false;
    await tx.registryImportPayload.deleteMany({ where: { importId } });
    return true;
  }

  async expireMappings(now: Date, userId?: string): Promise<number> {
    const expired = await this.prisma.registryImport.findMany({
      where: {
        ...(userId ? { userId } : {}),
        status: RegistryImportStatus.awaiting_mapping,
        mappingExpiresAt: { lte: now },
      },
      select: { id: true },
      orderBy: { mappingExpiresAt: 'asc' },
      take: REGISTRY_IMPORT_MAPPING_EXPIRY_BATCH_SIZE,
    });
    let count = 0;
    for (const item of expired)
      if (await this.expireMapping(item.id, now)) count += 1;
    return count;
  }

  async listRequeueableImports(staleBefore: Date) {
    return this.prisma.registryImport.findMany({
      where: {
        OR: [
          { status: RegistryImportStatus.queued },
          {
            status: RegistryImportStatus.processing,
            updatedAt: { lt: staleBefore },
          },
        ],
      },
      select: {
        id: true,
        userId: true,
        mappingRevision: true,
        status: true,
        updatedAt: true,
      },
    });
  }

  resetStaleProcessing(importId: string, staleBefore: Date) {
    return this.prisma.registryImport.updateMany({
      where: {
        id: importId,
        status: RegistryImportStatus.processing,
        updatedAt: { lt: staleBefore },
      },
      data: { status: RegistryImportStatus.queued, processingAttemptId: null },
    });
  }

  listImports(params: ListRegistryImportsParams) {
    return this.prisma.registryImport.findMany({
      where: { userId: params.userId, ...params.where },
      skip: params.skip,
      take: params.take,
      orderBy: { createdAt: 'desc' },
    });
  }

  async countCanonicalRecordsByImportIds(
    importIds: string[],
  ): Promise<Map<string, number>> {
    if (importIds.length === 0) return new Map();
    const groups = await this.prisma.registryRecord.groupBy({
      by: ['importId'],
      where: {
        importId: { in: importIds },
        isCanonical: true,
      },
      _count: { _all: true },
    });
    return new Map(groups.map((group) => [group.importId, group._count._all]));
  }

  countImports(userId: string, where: Prisma.RegistryImportWhereInput) {
    return this.prisma.registryImport.count({ where: { userId, ...where } });
  }

  countByUserIdAndStatus(userId: string, status: RegistryImportStatus) {
    return this.prisma.registryImport.count({ where: { userId, status } });
  }

  aggregateSizeByUserId(userId: string) {
    return this.prisma.registryImport.aggregate({
      where: { userId },
      _sum: { fileSizeBytes: true },
      _count: { _all: true },
    });
  }

  markFailed(importId: string, errorMessage: string, failureCode?: string) {
    return this.prisma.registryImport.update({
      where: { id: importId },
      data: {
        status: RegistryImportStatus.failed,
        finishedAt: new Date(),
        errorMessage,
        failureCode,
      },
    });
  }

  findStatusById(importId: string) {
    return this.prisma.registryImport.findUnique({
      where: { id: importId },
      select: { status: true, mappingRevision: true },
    });
  }

  async deleteImportWithRecords(importId: string, userId: string) {
    await this.prisma.$transaction(async (tx) => {
      // Match finalization's parent-row-then-canonical-lock order.
      const imports = await tx.$queryRaw<Array<{ userId: string }>>`
        SELECT "userId"
        FROM "RegistryImport"
        WHERE "id" = ${importId} AND "userId" = ${userId}
        FOR UPDATE
      `;
      const importOwner = imports[0]?.userId;
      if (!importOwner) return;

      const fingerprints = await tx.registryRecord.findMany({
        where: { importId },
        select: { operationFingerprint: true },
        distinct: ['operationFingerprint'],
      });
      await this.lockCanonicalReconciliation(tx, importOwner);
      await tx.registryImport.delete({ where: { id: importId } });
      await this.reconcileCanonicalRecordsInTransaction(
        tx,
        importOwner,
        fingerprints.map((item) => item.operationFingerprint),
        undefined,
        true,
      );
    }, REGISTRY_IMPORT_RECONCILIATION_TRANSACTION_OPTIONS);
  }

  private clearedMappingData(): Prisma.RegistryImportUpdateManyMutationInput {
    return {
      mappingStartedAt: null,
      mappingExpiresAt: null,
      sourceHeaders: Prisma.DbNull,
      sheetName: null,
      previewRows: Prisma.DbNull,
      assignments: Prisma.DbNull,
      reviewRequiredFields: Prisma.DbNull,
      unresolvedRequiredFields: Prisma.DbNull,
      reviewOptionalFields: Prisma.DbNull,
      unresolvedOptionalFields: Prisma.DbNull,
      optionalCandidateSourceColumnIndices: Prisma.DbNull,
      dictionaryVersion: null,
      sourceEncoding: null,
    };
  }

  private lockFileAdmission(
    tx: Prisma.TransactionClient,
    userId: string,
    contentHash: string,
  ): Promise<number> {
    return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${userId}:${contentHash}`}, 0))`;
  }

  private lockCanonicalReconciliation(
    tx: Prisma.TransactionClient,
    userId: string,
  ): Promise<number> {
    return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`registry-canonical:${userId}`}, 0))`;
  }

  listRecords(params: ListRegistryRecordsParams) {
    return this.prisma.registryRecord.findMany({
      where: { userId: params.userId, ...params.where },
      skip: params.skip,
      take: params.take,
      orderBy: params.orderBy,
    });
  }

  countRecords(userId: string, where: Prisma.RegistryRecordWhereInput) {
    return this.prisma.registryRecord.count({ where: { userId, ...where } });
  }
}
