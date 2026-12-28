import {
  BadRequestException,
  ConflictException,
  GoneException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  RegistryImportStatus as PrismaRegistryImportStatus,
} from '@prisma/client';
import { createHash, randomUUID } from 'crypto';
import { read, utils } from 'xlsx';
import { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { MessageResponseDto } from '../auth/dto/message-response.dto';
import { ListRegistryImportsQueryDto } from './dto/list-registry-imports-query.dto';
import { ListRegistryRecordsQueryDto } from './dto/list-registry-records-query.dto';
import {
  REGISTRY_IMPORT_COLUMN_SPECS,
  REGISTRY_IMPORT_ALL_COLUMN_SPECS,
  REGISTRY_IMPORT_IGNORED_HEADERS,
  REGISTRY_IMPORT_INSERT_BATCH_SIZE,
  REGISTRY_IMPORT_MAPPING_DICTIONARY_VERSION,
  REGISTRY_IMPORT_MAX_FILE_SIZE_BYTES,
  REGISTRY_IMPORT_MAX_FILES,
  REGISTRY_IMPORT_MAX_TOTAL_SIZE_BYTES,
  REGISTRY_IMPORT_QUEUE_ATTEMPTS,
  REGISTRY_IMPORT_QUEUE_BACKOFF_MS,
  REGISTRY_IMPORT_STALE_TIMEOUT_MS,
  REGISTRY_IMPORT_SUPPORTED_EXTENSIONS,
} from './constants/registry-import.constants';
import { RegistryImportItemDto } from './dto/registry-import-item.dto';
import { ConfirmRegistryImportMappingDto } from './dto/confirm-registry-import-mapping.dto';
import { RegistryImportMappingDto } from './dto/registry-import-mapping.dto';
import { RegistryImportFileType } from './dto/registry-import-item.dto';
import { RegistryImportListResponseDto } from './dto/registry-import-list-response.dto';
import { RegistryImportStatus } from './dto/registry-import-status.dto';
import { RegistryImportStatsDto } from './dto/registry-import-stats.dto';
import { RegistryRecordItemDto } from './dto/registry-record-item.dto';
import { RegistryRecordListResponseDto } from './dto/registry-record-list-response.dto';
import { ParsedRegistryRecord } from './types/parsed-registry-record.type';
import { UploadedRegistryImportFile } from './types/registry-import-file.type';
import { RegistryImportRepository } from './registry-import.repository';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import {
  REGISTRY_IMPORT_QUEUE_NAME,
  RegistryImportJobData,
} from './registry-import.queue';

type RegistryImportRecord = {
  id: string;
  originalFileName: string;
  status: PrismaRegistryImportStatus;
  fileSizeBytes: bigint;
  rowCount: number;
  errorMessage: string | null;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  mappingRevision: number;
  reviewRequiredFields?: Prisma.JsonValue | null;
  unresolvedRequiredFields?: Prisma.JsonValue | null;
  reviewOptionalFields?: Prisma.JsonValue | null;
  unresolvedOptionalFields?: Prisma.JsonValue | null;
  optionalCandidateSourceColumnIndices?: Prisma.JsonValue | null;
  mappingExpiresAt?: Date | null;
  failureCode?: string | null;
  sourceHeaders?: Prisma.JsonValue | null;
  sourceEncoding?: string | null;
  sheetName?: string | null;
  previewRows?: Prisma.JsonValue | null;
  assignments?: Prisma.JsonValue | null;
  dictionaryVersion?: string | null;
};

type ParsedWorkbook = {
  firstSheetName: string | null;
  rows: (string | number | boolean | Date | null)[][];
  sourceEncoding: CsvSourceEncoding | null;
};

type CsvSourceEncoding = 'utf8' | 'windows-1251';

type DenseWorksheetCell = {
  t?: string;
  v?: unknown;
  w?: string;
};

type RegistryRecordListItem = {
  id: string;
  importId: string;
  rowNumber: number;
  sellerRegionCode: string | null;
  sellerDistrictCode: string | null;
  sellerIpn: string | null;
  sellerName: string | null;
  buyerRegionCode: string | null;
  buyerDistrictCode: string | null;
  buyerIpn: string | null;
  buyerName: string | null;
  invoiceDate: Date | null;
  itemDescription: string | null;
  uktzedCode: string | null;
  unitName: string | null;
  unitPriceActual: Prisma.Decimal | null;
  createdAt: Date;
};

type RegistryRecordCreateInputDraft = Prisma.RegistryRecordCreateManyInput & {
  operationFingerprint: string;
  duplicateGroupKey: string;
  isCanonical: boolean;
};

type SourceColumn = {
  sourceColumnIndex: number;
  header: string;
  label: string;
};
type StoredAssignment = {
  field: string;
  sourceColumnIndex: number;
  matchType: 'canonical' | 'synonym' | 'manual';
};

@Injectable()
export class RegistryImportService {
  private readonly mappingTtlHours: number;

  constructor(
    private readonly registryImportRepository: RegistryImportRepository,
    @InjectQueue(REGISTRY_IMPORT_QUEUE_NAME)
    private readonly registryImportQueue: Queue<RegistryImportJobData>,
  ) {
    const configuredTtl = Number(
      process.env.REGISTRY_IMPORT_MAPPING_TTL_HOURS ?? 0.5,
    );
    if (
      !Number.isFinite(configuredTtl) ||
      configuredTtl <= 0 ||
      configuredTtl > 24
    ) {
      throw new Error(
        'REGISTRY_IMPORT_MAPPING_TTL_HOURS must be greater than 0 and no more than 24.',
      );
    }
    this.mappingTtlHours = configuredTtl;
  }

  async uploadFiles(
    user: AuthenticatedUser,
    files: UploadedRegistryImportFile[],
  ): Promise<RegistryImportItemDto[]> {
    if (files.length === 0) {
      throw new BadRequestException(
        'At least one XLSX or CSV file is required.',
      );
    }

    if (files.length > REGISTRY_IMPORT_MAX_FILES) {
      throw new BadRequestException(
        `No more than ${REGISTRY_IMPORT_MAX_FILES} files can be uploaded at once.`,
      );
    }

    const totalSizeBytes = files.reduce((total, file) => total + file.size, 0);

    if (totalSizeBytes > REGISTRY_IMPORT_MAX_TOTAL_SIZE_BYTES) {
      throw new BadRequestException(
        `The total upload size must not exceed ${REGISTRY_IMPORT_MAX_TOTAL_SIZE_BYTES} bytes.`,
      );
    }

    const items: RegistryImportItemDto[] = [];
    for (const file of files)
      items.push(await this.createImportMetadataForFile(user, file));
    return items;
  }

  async listImports(
    user: AuthenticatedUser,
    query: ListRegistryImportsQueryDto,
  ): Promise<RegistryImportListResponseDto> {
    await this.registryImportRepository.expireMappings(new Date(), user.userId);
    const page = query.page ?? 1;
    const perPage = query.perPage ?? 5;
    const skip = (page - 1) * perPage;
    const where = this.buildRegistryImportWhere(query);

    const [imports, total] = await Promise.all([
      this.registryImportRepository.listImports({
        userId: user.userId,
        where,
        skip,
        take: perPage,
      }),
      this.registryImportRepository.countImports(user.userId, where),
    ]);
    const completedImportIds = imports
      .filter((item) => item.status === PrismaRegistryImportStatus.completed)
      .map((item) => item.id);
    const retainedRecordCounts = completedImportIds.length
      ? await this.registryImportRepository.countCanonicalRecordsByImportIds(
          completedImportIds,
        )
      : new Map<string, number>();

    return {
      items: imports.map((item) => {
        const savedRowCount =
          item.status === PrismaRegistryImportStatus.completed
            ? Math.min(
                item.rowCount,
                Math.max(0, retainedRecordCounts.get(item.id) ?? 0),
              )
            : null;
        const duplicateRowCount =
          savedRowCount !== null
            ? Math.max(0, item.rowCount - savedRowCount)
            : null;
        return this.toRegistryImportItemDto(
          item,
          duplicateRowCount,
          savedRowCount,
        );
      }),
      total,
      page,
      perPage,
    };
  }

  async getStats(user: AuthenticatedUser): Promise<RegistryImportStatsDto> {
    await this.registryImportRepository.expireMappings(new Date(), user.userId);
    const [
      completedCount,
      processingCount,
      queuedCount,
      awaitingMappingCount,
      failedCount,
      aggregate,
    ] = await Promise.all([
      this.registryImportRepository.countByUserIdAndStatus(
        user.userId,
        PrismaRegistryImportStatus.completed,
      ),
      this.registryImportRepository.countByUserIdAndStatus(
        user.userId,
        PrismaRegistryImportStatus.processing,
      ),
      this.registryImportRepository.countByUserIdAndStatus(
        user.userId,
        PrismaRegistryImportStatus.queued,
      ),
      this.registryImportRepository.countByUserIdAndStatus(
        user.userId,
        PrismaRegistryImportStatus.awaiting_mapping,
      ),
      this.registryImportRepository.countByUserIdAndStatus(
        user.userId,
        PrismaRegistryImportStatus.failed,
      ),
      this.registryImportRepository.aggregateSizeByUserId(user.userId),
    ]);

    const totalSizeBytes = Number(aggregate._sum.fileSizeBytes ?? 0n);

    return {
      completedCount,
      processingCount,
      queuedCount,
      awaitingMappingCount,
      failedCount,
      totalFiles: aggregate._count._all,
      totalSizeBytes,
      totalSizeMb: Number((totalSizeBytes / (1024 * 1024)).toFixed(1)),
    };
  }

  async getMapping(
    user: AuthenticatedUser,
    importId: string,
  ): Promise<RegistryImportMappingDto> {
    let record = await this.registryImportRepository.getOwnedImportForMapping(
      importId,
      user.userId,
    );
    if (!record) throw new NotFoundException('Registry import not found');
    if (record.failureCode === 'MAPPING_EXPIRED') {
      throw new GoneException({
        code: 'MAPPING_EXPIRED',
        message: 'Column mapping expired. Upload the file again.',
      });
    }
    if (record.status !== PrismaRegistryImportStatus.awaiting_mapping) {
      throw new ConflictException(
        'This import is not waiting for column mapping.',
      );
    }
    let now = new Date();
    if (!record.mappingExpiresAt || record.mappingExpiresAt <= now) {
      const expired = await this.registryImportRepository.expireMapping(
        importId,
        now,
      );
      if (expired) {
        throw new GoneException({
          code: 'MAPPING_EXPIRED',
          message: 'Column mapping expired. Upload the file again.',
        });
      }
      const latest =
        await this.registryImportRepository.getOwnedImportForMapping(
          importId,
          user.userId,
        );
      if (latest?.failureCode === 'MAPPING_EXPIRED') {
        throw new GoneException({
          code: 'MAPPING_EXPIRED',
          message: 'Column mapping expired. Upload the file again.',
        });
      }
      if (
        !latest ||
        latest.status !== PrismaRegistryImportStatus.awaiting_mapping
      ) {
        throw new ConflictException(
          'This import is no longer waiting for column mapping.',
        );
      }
      throw new GoneException({
        code: 'MAPPING_EXPIRED',
        message: 'Column mapping expired. Upload the file again.',
      });
    }
    const validFields = new Set<string>(
      REGISTRY_IMPORT_COLUMN_SPECS.map((spec) => spec.field),
    );
    const storedAssignments = this.readJsonArray<StoredAssignment>(
      record.assignments,
    ).filter((assignment) => validFields.has(assignment.field));
    if (
      record.dictionaryVersion !== REGISTRY_IMPORT_MAPPING_DICTIONARY_VERSION
    ) {
      const assignedFields = new Set(
        storedAssignments.map((assignment) => assignment.field),
      );
      const unresolvedRequiredFields = REGISTRY_IMPORT_COLUMN_SPECS.filter(
        (spec) => spec.required && !assignedFields.has(spec.field),
      ).map((spec) => spec.field);
      const reviewRequiredFields = [
        ...new Set([
          ...this.readJsonArray<string>(record.reviewRequiredFields).filter(
            (field) => validFields.has(field),
          ),
          ...unresolvedRequiredFields,
        ]),
      ];
      const outcome =
        await this.registryImportRepository.refreshAwaitingMappingPolicy(
          importId,
          user.userId,
          record.mappingRevision,
          {
            assignments: storedAssignments,
            reviewRequiredFields,
            unresolvedRequiredFields,
            dictionaryVersion: REGISTRY_IMPORT_MAPPING_DICTIONARY_VERSION,
          },
        );
      if (outcome === 'expired') {
        throw new GoneException({
          code: 'MAPPING_EXPIRED',
          message: 'Column mapping expired. Upload the file again.',
        });
      }
      if (outcome === 'missing')
        throw new NotFoundException('Registry import not found');
      if (outcome === 'conflict') {
        const latest =
          await this.registryImportRepository.getOwnedImportForMapping(
            importId,
            user.userId,
          );
        if (latest?.failureCode === 'MAPPING_EXPIRED') {
          throw new GoneException({
            code: 'MAPPING_EXPIRED',
            message: 'Column mapping expired. Upload the file again.',
          });
        }
        throw new ConflictException(
          'The mapping review is no longer current. Reload the import and try again.',
        );
      }
      record = await this.registryImportRepository.getOwnedImportForMapping(
        importId,
        user.userId,
      );
      if (!record) throw new NotFoundException('Registry import not found');
      if (record.failureCode === 'MAPPING_EXPIRED') {
        throw new GoneException({
          code: 'MAPPING_EXPIRED',
          message: 'Column mapping expired. Upload the file again.',
        });
      }
      if (record.status !== PrismaRegistryImportStatus.awaiting_mapping)
        throw new ConflictException(
          'This import is no longer waiting for column mapping.',
        );
    }

    now = new Date();
    if (!record.mappingExpiresAt || record.mappingExpiresAt <= now) {
      const expired = await this.registryImportRepository.expireMapping(
        importId,
        now,
      );
      const latest =
        expired === true
          ? null
          : await this.registryImportRepository.getOwnedImportForMapping(
              importId,
              user.userId,
            );
      if (expired || latest?.failureCode === 'MAPPING_EXPIRED') {
        throw new GoneException({
          code: 'MAPPING_EXPIRED',
          message: 'Column mapping expired. Upload the file again.',
        });
      }
      if (
        !latest ||
        latest.status !== PrismaRegistryImportStatus.awaiting_mapping
      )
        throw new ConflictException(
          'This import is no longer waiting for column mapping.',
        );
      if (!latest.mappingExpiresAt || latest.mappingExpiresAt <= new Date()) {
        throw new GoneException({
          code: 'MAPPING_EXPIRED',
          message: 'Column mapping expired. Upload the file again.',
        });
      }
      record = latest;
      now = new Date();
    }

    const columns = this.readJsonArray<SourceColumn>(record.sourceHeaders);
    const previewRows = this.readJsonArray<string[]>(record.previewRows);
    const assignments = this.readJsonArray<StoredAssignment>(
      record.assignments,
    ).filter((assignment) => validFields.has(assignment.field));
    if (!record.mappingExpiresAt) {
      throw new GoneException({
        code: 'MAPPING_EXPIRED',
        message: 'Column mapping expired. Upload the file again.',
      });
    }
    const remainingSeconds = Math.max(
      0,
      Math.ceil((record.mappingExpiresAt.getTime() - now.getTime()) / 1000),
    );
    return {
      importId,
      revision: record.mappingRevision,
      dictionaryVersion: record.dictionaryVersion ?? '1',
      sheetName: record.sheetName ?? null,
      fields: REGISTRY_IMPORT_COLUMN_SPECS.map(
        ({ field, header, required, expectedType }) => ({
          field,
          label: header,
          required,
          expectedType,
        }),
      ),
      columns: columns.map((column) => ({
        ...column,
        sampleValues: previewRows.map(
          (row) => row[column.sourceColumnIndex] ?? '',
        ),
        sampleCellKinds: previewRows.map((row) =>
          this.previewCellKind(row[column.sourceColumnIndex] ?? ''),
        ),
      })),
      assignments,
      reviewRequiredFields: this.readJsonArray<string>(
        record.reviewRequiredFields,
      ).filter((field) => validFields.has(field)),
      unresolvedRequiredFields: this.readJsonArray<string>(
        record.unresolvedRequiredFields,
      ).filter((field) => validFields.has(field)),
      reviewOptionalFields: [],
      unresolvedOptionalFields: [],
      optionalCandidateSourceColumnIndices: this.readJsonArray<number>(
        record.optionalCandidateSourceColumnIndices,
      ),
      compatibilityFeedback: this.buildCompatibilityFeedback(
        columns,
        previewRows,
      ),
      mappingExpiresAt: record.mappingExpiresAt,
      serverTime: now,
      remainingSeconds,
    };
  }

  async confirmMapping(
    user: AuthenticatedUser,
    importId: string,
    body: ConfirmRegistryImportMappingDto,
  ): Promise<RegistryImportItemDto> {
    const record = await this.registryImportRepository.getOwnedImportForMapping(
      importId,
      user.userId,
    );
    if (!record) throw new NotFoundException('Registry import not found');
    if (record.failureCode === 'MAPPING_EXPIRED') {
      throw new GoneException({
        code: 'MAPPING_EXPIRED',
        message: 'Column mapping expired. Upload the file again.',
      });
    }
    if (
      record.status === PrismaRegistryImportStatus.awaiting_mapping &&
      record.dictionaryVersion !== REGISTRY_IMPORT_MAPPING_DICTIONARY_VERSION
    ) {
      await this.getMapping(user, importId);
      throw new ConflictException(
        'The mapping review was updated. Reload the import and try again.',
      );
    }
    if (
      record.status !== PrismaRegistryImportStatus.awaiting_mapping ||
      record.mappingRevision !== body.revision
    ) {
      throw new ConflictException(
        'The mapping review is no longer current. Reload the import and try again.',
      );
    }
    const columns = this.readJsonArray<SourceColumn>(record.sourceHeaders);
    const validFields = new Set(
      REGISTRY_IMPORT_COLUMN_SPECS.map((spec) => spec.field),
    );
    const assignedFields = new Set<string>();
    const assignedColumns = new Set<number>();
    const assignments: StoredAssignment[] = [];
    for (const assignment of body.assignments ?? []) {
      if (
        !validFields.has(
          assignment.field as (typeof REGISTRY_IMPORT_COLUMN_SPECS)[number]['field'],
        )
      ) {
        throw new BadRequestException(
          `Unknown or ignored mapping target: ${assignment.field}.`,
        );
      }
      if (
        !columns.some(
          (column) => column.sourceColumnIndex === assignment.sourceColumnIndex,
        )
      ) {
        throw new BadRequestException(
          'A mapping refers to a source column that is not in this file.',
        );
      }
      if (
        assignedFields.has(assignment.field) ||
        assignedColumns.has(assignment.sourceColumnIndex)
      ) {
        throw new BadRequestException(
          'Each target and source column can be assigned only once.',
        );
      }
      assignedFields.add(assignment.field);
      assignedColumns.add(assignment.sourceColumnIndex);
      assignments.push({ ...assignment, matchType: 'manual' });
    }
    const missingRequired = REGISTRY_IMPORT_COLUMN_SPECS.filter(
      (spec) => spec.required && !assignedFields.has(spec.field),
    );
    if (missingRequired.length) {
      throw new BadRequestException(
        `Required mappings are missing: ${missingRequired.map((item) => item.field).join(', ')}.`,
      );
    }

    const outcome = await this.registryImportRepository.updateConfirmedMapping(
      importId,
      user.userId,
      body.revision,
      assignments,
    );
    if (outcome === 'missing')
      throw new NotFoundException('Registry import not found');
    if (outcome === 'expired')
      throw new GoneException({
        code: 'MAPPING_EXPIRED',
        message: 'Column mapping expired. Upload the file again.',
      });
    if (outcome !== 'updated')
      throw new ConflictException(
        'The mapping review is no longer current. Reload the import and try again.',
      );

    try {
      await this.enqueueImport({
        importId,
        userId: user.userId,
        mappingRevision: body.revision + 1,
      });
    } catch {
      // Keep the queued state and durable payload so periodic recovery can retry.
    }
    const updated = await this.registryImportRepository.findOwnedImportById(
      importId,
      user.userId,
    );
    if (!updated) throw new NotFoundException('Registry import not found');
    if (updated.status !== PrismaRegistryImportStatus.completed) {
      return this.toRegistryImportItemDto(updated);
    }

    const retainedRecordCounts =
      await this.registryImportRepository.countCanonicalRecordsByImportIds([
        importId,
      ]);
    const savedRowCount = Math.min(
      updated.rowCount,
      Math.max(0, retainedRecordCounts.get(importId) ?? 0),
    );
    return this.toRegistryImportItemDto(
      updated,
      Math.max(0, updated.rowCount - savedRowCount),
      savedRowCount,
    );
  }

  private readJsonArray<T>(value: Prisma.JsonValue | null | undefined): T[] {
    return Array.isArray(value) ? (value as T[]) : [];
  }

  private previewCellKind(value: string): 'blank' | 'date' | 'number' | 'text' {
    if (!value) return 'blank';
    if (/^\d{1,4}[./-]\d{1,2}[./-]\d{1,4}$/u.test(value)) return 'date';
    if (/^-?\d+(?:[.,]\d+)?$/u.test(value.replaceAll(' ', ''))) return 'number';
    return 'text';
  }

  private buildCompatibilityFeedback(
    columns: SourceColumn[],
    previewRows: string[][],
  ): Record<string, unknown> {
    const expectedTypes = [
      ...new Set(REGISTRY_IMPORT_COLUMN_SPECS.map((spec) => spec.expectedType)),
    ];
    const entries = expectedTypes.flatMap((expectedType) =>
      columns.map((column) => {
        const values = previewRows.map(
          (row) => row[column.sourceColumnIndex] ?? '',
        );
        const nonBlank = values
          .map((value, sampleIndex) => ({ value, sampleIndex }))
          .filter((item) => item.value.trim());
        if (!nonBlank.length)
          return {
            expectedType,
            sourceColumnIndex: column.sourceColumnIndex,
            assessment: 'insufficient_sample',
            warnings: [],
          };
        if (expectedType === 'text')
          return {
            expectedType,
            sourceColumnIndex: column.sourceColumnIndex,
            assessment: 'no_warning',
            warnings: [],
          };
        const warnings = nonBlank
          .filter(({ value }) =>
            expectedType === 'decimal'
              ? this.toOptionalDecimal(value) === null
              : this.toOptionalDate(value) === null,
          )
          .map(({ sampleIndex }) => ({
            sampleIndex,
            code: 'POTENTIAL_TYPE_MISMATCH',
            severity: 'warning',
            message: `Sample value may not match the expected ${expectedType} type.`,
          }));
        return {
          expectedType,
          sourceColumnIndex: column.sourceColumnIndex,
          assessment: warnings.length ? 'warning' : 'no_warning',
          warnings,
        };
      }),
    );
    return { scope: 'preview', sampledRowCount: previewRows.length, entries };
  }

  async listRecords(
    user: AuthenticatedUser,
    query: ListRegistryRecordsQueryDto,
  ): Promise<RegistryRecordListResponseDto> {
    const page = query.page ?? 1;
    const perPage = query.perPage ?? 50;
    const skip = (page - 1) * perPage;
    const where = this.buildRegistryRecordWhere(query);
    const orderBy = this.buildRegistryRecordOrderBy(
      query.sortBy ?? 'invoiceDate',
      query.sortOrder ?? 'desc',
    );

    const [items, total] = await Promise.all([
      this.registryImportRepository.listRecords({
        userId: user.userId,
        where,
        skip,
        take: perPage,
        orderBy,
      }),
      this.registryImportRepository.countRecords(user.userId, where),
    ]);

    return {
      items: items.map((item) => this.toRegistryRecordItemDto(item)),
      total,
      page,
      perPage,
    };
  }

  async deleteImport(
    user: AuthenticatedUser,
    importId: string,
  ): Promise<MessageResponseDto> {
    const ownedImport = await this.registryImportRepository.findOwnedImportById(
      importId,
      user.userId,
    );

    if (!ownedImport) {
      throw new NotFoundException('Registry import not found');
    }

    await this.registryImportRepository.deleteImportWithRecords(
      importId,
      user.userId,
    );

    return {
      message: 'Registry import deleted successfully.',
    };
  }

  private async createImportMetadataForFile(
    user: AuthenticatedUser,
    file: UploadedRegistryImportFile,
  ): Promise<RegistryImportItemDto> {
    const normalizedFileName = this.normalizeUploadedFileName(
      file.originalname,
    );
    const validationError = this.getFileValidationError(
      normalizedFileName,
      file.size,
      file.exceedsFileLimit,
      Boolean(file.buffer),
    );
    let record: Awaited<
      ReturnType<
        RegistryImportRepository['createImportWithPayloadUnlessDuplicate']
      >
    >['record'];
    let duplicate: boolean;
    try {
      const created =
        await this.registryImportRepository.createImportWithPayloadUnlessDuplicate(
          {
            userId: user.userId,
            originalFileName: normalizedFileName,
            contentHash: file.contentHash,
            fileSizeBytes: BigInt(file.size),
            status: validationError
              ? PrismaRegistryImportStatus.failed
              : PrismaRegistryImportStatus.queued,
            errorMessage: validationError,
            finishedAt: validationError ? new Date() : null,
            dictionaryVersion: REGISTRY_IMPORT_MAPPING_DICTIONARY_VERSION,
          },
          validationError ? undefined : file.buffer,
        );
      record = created.record;
      duplicate = created.duplicate;
    } finally {
      file.buffer = undefined;
    }
    const importRecord = record;

    if (validationError || duplicate) {
      return this.toRegistryImportItemDto(importRecord);
    }

    try {
      await this.enqueueImport({
        importId: importRecord.id,
        userId: user.userId,
        mappingRevision: 0,
      });
    } catch {
      const currentImport =
        await this.registryImportRepository.findOwnedImportById(
          importRecord.id,
          user.userId,
        );

      return this.toRegistryImportItemDto(currentImport ?? importRecord);
    }

    return this.toRegistryImportItemDto(importRecord);
  }

  private getFileValidationError(
    fileName: string,
    fileSizeBytes: number,
    exceedsFileLimit: boolean,
    hasBuffer: boolean,
  ): string | null {
    const normalizedFileName = fileName.toLowerCase();

    if (
      !REGISTRY_IMPORT_SUPPORTED_EXTENSIONS.some((extension) =>
        normalizedFileName.endsWith(extension),
      )
    ) {
      return 'Only .xlsx and .csv files are supported.';
    }

    if (
      exceedsFileLimit ||
      fileSizeBytes > REGISTRY_IMPORT_MAX_FILE_SIZE_BYTES
    ) {
      return 'File size must not exceed 20 MiB.';
    }

    if (!hasBuffer)
      return 'The uploaded file could not be buffered. Try again.';

    if (!Number.isSafeInteger(fileSizeBytes) || fileSizeBytes < 0) {
      return 'The uploaded file size is invalid.';
    }

    return null;
  }

  private normalizeUploadedFileName(fileName: string): string {
    const normalizedInput = fileName.normalize('NFC');

    if (!this.looksLikeMultipartMojibake(normalizedInput)) {
      return normalizedInput;
    }

    const decoded = Buffer.from(normalizedInput, 'latin1')
      .toString('utf8')
      .normalize('NFC');

    return this.looksLikeMultipartMojibake(decoded) ? normalizedInput : decoded;
  }

  private looksLikeMultipartMojibake(value: string): boolean {
    return /(?:Ã.|Ð.|Ñ.)/u.test(value);
  }

  private async enqueueImport(data: RegistryImportJobData): Promise<void> {
    const jobId = `${data.importId}-r${data.mappingRevision}`;
    const existing = await this.registryImportQueue.getJob(jobId);
    if (existing) {
      const state = await existing.getState();
      if (['waiting', 'active', 'delayed', 'waiting-children'].includes(state))
        return;
      await existing.remove();
    }
    await this.registryImportQueue.add('process', data, {
      jobId,
      attempts: REGISTRY_IMPORT_QUEUE_ATTEMPTS,
      backoff: { type: 'exponential', delay: REGISTRY_IMPORT_QUEUE_BACKOFF_MS },
      removeOnComplete: true,
      removeOnFail: false,
    });
  }

  async processQueuedImport(
    data: RegistryImportJobData,
    attemptId: string,
  ): Promise<void> {
    const claimed = await this.registryImportRepository.claimProcessing(
      data.importId,
      data.userId,
      data.mappingRevision,
      attemptId,
    );
    if (!claimed) return;

    const importRecord =
      await this.registryImportRepository.findOwnedImportById(
        data.importId,
        data.userId,
      );
    const payload = await this.registryImportRepository.getPayload(
      data.importId,
    );
    if (!importRecord || !payload) {
      await this.registryImportRepository.failAttempt(
        data.importId,
        attemptId,
        'The uploaded file payload is unavailable. Upload the file again.',
        'PAYLOAD_UNAVAILABLE',
      );
      return;
    }

    const currentFields = new Set<string>(
      REGISTRY_IMPORT_COLUMN_SPECS.map((spec) => spec.field),
    );
    const confirmedAssignments =
      data.mappingRevision > 0
        ? this.readJsonArray<StoredAssignment>(importRecord.assignments).filter(
            (assignment) => currentFields.has(assignment.field),
          )
        : null;
    const prepared =
      await this.registryImportRepository.prepareProcessingAttemptForDictionaryVersion(
        data.importId,
        data.userId,
        attemptId,
        REGISTRY_IMPORT_MAPPING_DICTIONARY_VERSION,
        confirmedAssignments === null ? undefined : confirmedAssignments,
      );
    if (!prepared) return;

    const file: UploadedRegistryImportFile = {
      originalname: importRecord.originalFileName,
      buffer: Buffer.from(payload.content),
      size: Number(importRecord.fileSizeBytes),
      contentHash: '',
      exceedsFileLimit: false,
    };
    await this.processWorkbookImport(
      data,
      attemptId,
      file,
      confirmedAssignments,
      importRecord.sourceEncoding,
    );
  }

  async getImportStatus(
    importId: string,
  ): Promise<PrismaRegistryImportStatus | null> {
    const importRecord =
      await this.registryImportRepository.findStatusById(importId);
    return importRecord?.status ?? null;
  }

  async markQueueJobFailed(
    importId: string,
    attemptId: string,
    errorMessage: string,
  ): Promise<void> {
    await this.registryImportRepository.failAttempt(
      importId,
      attemptId,
      errorMessage,
    );
  }

  async recoverStaleImports(): Promise<void> {
    const now = new Date();
    await this.registryImportRepository.expireMappings(now);
    const staleBefore = new Date(
      now.getTime() - REGISTRY_IMPORT_STALE_TIMEOUT_MS,
    );
    const requeueable =
      await this.registryImportRepository.listRequeueableImports(staleBefore);
    for (const item of requeueable) {
      if (item.status === PrismaRegistryImportStatus.processing) {
        const reset = await this.registryImportRepository.resetStaleProcessing(
          item.id,
          staleBefore,
        );
        if (!reset.count) continue;
      }
      try {
        await this.enqueueImport({
          importId: item.id,
          userId: item.userId,
          mappingRevision: item.mappingRevision,
        });
      } catch {
        // Keep the durable queued state; the next recovery pass retries enqueue.
      }
    }
  }

  private async processWorkbookImport(
    data: RegistryImportJobData,
    attemptId: string,
    file: UploadedRegistryImportFile,
    confirmedAssignments: StoredAssignment[] | null,
    preferredCsvEncoding: string | null,
  ): Promise<void> {
    const confirmedDateColumn = confirmedAssignments?.find(
      (item) => item.field === 'invoiceDate',
    )?.sourceColumnIndex;
    const { firstSheetName, rows, sourceEncoding } = this.parseSpreadsheetRows(
      file,
      confirmedDateColumn === undefined ? [] : [confirmedDateColumn],
      preferredCsvEncoding,
      confirmedAssignments !== null,
    );
    const headerRowIndex = this.getHeaderRowIndex(rows);
    if (!firstSheetName || headerRowIndex === -1) {
      await this.registryImportRepository.failAttempt(
        data.importId,
        attemptId,
        firstSheetName
          ? 'The worksheet is empty.'
          : 'The spreadsheet does not contain any sheets.',
      );
      return;
    }

    const headerRow = rows[headerRowIndex].map((value) =>
      this.normalizeCellValue(value),
    );
    const dataRows = this.getNormalizedDataRows(rows.slice(headerRowIndex + 1));
    let assignments: StoredAssignment[];
    if (confirmedAssignments) {
      assignments = confirmedAssignments;
    } else {
      const analysis = this.analyzeColumnMapping(
        headerRow,
        dataRows,
        firstSheetName,
      );
      const mappingStartedAt = new Date();
      const expiresAt = new Date(
        mappingStartedAt.getTime() + this.mappingTtlHours * 60 * 60 * 1000,
      );
      const saved = await this.registryImportRepository.saveMappingAnalysis(
        data.importId,
        attemptId,
        {
          sourceHeaders: analysis.columns,
          sourceEncoding,
          sheetName: analysis.sheetName,
          previewRows: analysis.previewRows,
          assignments: analysis.assignments,
          reviewRequiredFields: analysis.reviewRequiredFields,
          unresolvedRequiredFields: analysis.unresolvedRequiredFields,
          reviewOptionalFields: analysis.reviewOptionalFields,
          unresolvedOptionalFields: analysis.unresolvedOptionalFields,
          optionalCandidateSourceColumnIndices:
            analysis.optionalCandidateSourceColumnIndices,
          needsReview: analysis.needsReview,
          mappingStartedAt,
          expiresAt,
          dictionaryVersion: REGISTRY_IMPORT_MAPPING_DICTIONARY_VERSION,
        },
      );
      if (!saved || analysis.needsReview) return;
      assignments = analysis.assignments;
    }

    const assignedFields = new Set(assignments.map((item) => item.field));
    const missingRequiredFields = REGISTRY_IMPORT_COLUMN_SPECS.filter(
      (spec) => spec.required && !assignedFields.has(spec.field),
    ).map((spec) => spec.field);
    if (missingRequiredFields.length) {
      await this.registryImportRepository.failAttempt(
        data.importId,
        attemptId,
        `Required mappings are missing: ${missingRequiredFields.join(', ')}.`,
        'MAPPING_INCOMPLETE',
      );
      return;
    }

    const assignmentsByField = new Map(
      assignments.map((item) => [item.field, item.sourceColumnIndex]),
    );
    const parsedRows = dataRows.map((row, index) =>
      this.mapRowToParsedRecord(row, index + 2, assignmentsByField),
    );
    const fingerprints = await this.persistParsedRows(
      data.importId,
      data.userId,
      attemptId,
      parsedRows,
    );
    await this.registryImportRepository.finalizeAttempt(
      data.importId,
      data.userId,
      attemptId,
      parsedRows.length,
      fingerprints,
    );
  }

  private analyzeColumnMapping(
    headerRow: string[],
    dataRows: string[][],
    sheetName: string,
  ) {
    let maxColumns = headerRow.length;
    for (const row of dataRows) maxColumns = Math.max(maxColumns, row.length);
    const normalize = (value: string) =>
      value
        .normalize('NFC')
        .replace(/^\uFEFF/u, '')
        .trim()
        .replace(/\s+/gu, ' ')
        .replace(/[’‘`]/gu, "'")
        .toLocaleLowerCase('uk-UA');
    const counts = new Map<string, number>();
    const columns: SourceColumn[] = Array.from(
      { length: maxColumns },
      (_, sourceColumnIndex) => {
        const header = headerRow[sourceColumnIndex] ?? '';
        const key = normalize(header);
        if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
        return {
          sourceColumnIndex,
          header,
          label: header || `Column ${sourceColumnIndex + 1}`,
        };
      },
    );
    const seen = new Map<string, number>();
    for (const column of columns) {
      const key = normalize(column.header);
      if (!key || (counts.get(key) ?? 0) < 2) continue;
      const ordinal = (seen.get(key) ?? 0) + 1;
      seen.set(key, ordinal);
      column.label = `${column.header} (${ordinal})`;
    }

    const normalizedHeaders = columns.map((column) => normalize(column.header));
    const assignments: StoredAssignment[] = [];
    const reservedSource = new Set<number>();
    const canonicalCounts = new Map<string, number>();
    const ambiguousOptional: string[] = [];

    // Reserve every canonical source before attempting any synonyms.
    for (const spec of REGISTRY_IMPORT_COLUMN_SPECS) {
      const matching = normalizedHeaders.flatMap((header, index) =>
        header === normalize(spec.header) ? [index] : [],
      );
      canonicalCounts.set(spec.field, matching.length);
      matching.forEach((index) => reservedSource.add(index));
      if (spec.field === 'unitPriceActual') {
        if (matching.length === 1)
          assignments.push({
            field: spec.field,
            sourceColumnIndex: matching[0],
            matchType: 'canonical',
          });
        else if (matching.length === 2)
          assignments.push({
            field: spec.field,
            sourceColumnIndex: matching[1],
            matchType: 'canonical',
          });
      } else if (matching.length === 1) {
        assignments.push({
          field: spec.field,
          sourceColumnIndex: matching[0],
          matchType: 'canonical',
        });
      } else if (matching.length > 1 && !spec.required) {
        ambiguousOptional.push(spec.field);
      }
    }

    const assignedFields = new Set(assignments.map((item) => item.field));
    const synonymEdges = new Map<string, Set<number>>();
    const sourceTargets = new Map<number, Set<string>>();
    for (const spec of REGISTRY_IMPORT_COLUMN_SPECS.filter(
      (item) => !item.required && !assignedFields.has(item.field),
    )) {
      if (
        spec.synonyms.some((synonym) =>
          normalizedHeaders.some(
            (header, index) =>
              reservedSource.has(index) && header === normalize(synonym),
          ),
        )
      ) {
        ambiguousOptional.push(spec.field);
      }
    }
    for (const spec of REGISTRY_IMPORT_COLUMN_SPECS) {
      if (
        assignedFields.has(spec.field) ||
        (canonicalCounts.get(spec.field) ?? 0) > 0
      )
        continue;
      for (
        let sourceColumnIndex = 0;
        sourceColumnIndex < columns.length;
        sourceColumnIndex += 1
      ) {
        if (reservedSource.has(sourceColumnIndex)) continue;
        if (
          !spec.synonyms.some(
            (synonym) =>
              normalize(synonym) === normalizedHeaders[sourceColumnIndex],
          )
        )
          continue;
        const indexes = synonymEdges.get(spec.field) ?? new Set<number>();
        indexes.add(sourceColumnIndex);
        synonymEdges.set(spec.field, indexes);
        const targets =
          sourceTargets.get(sourceColumnIndex) ?? new Set<string>();
        targets.add(spec.field);
        sourceTargets.set(sourceColumnIndex, targets);
      }
    }
    for (const [field, indexes] of synonymEdges) {
      const fieldSpec = REGISTRY_IMPORT_COLUMN_SPECS.find(
        (item) => item.field === field,
      );
      if (fieldSpec && !fieldSpec.required && indexes.size > 1)
        ambiguousOptional.push(field);
      if (indexes.size !== 1) continue;
      const [sourceColumnIndex] = [...indexes];
      if (sourceTargets.get(sourceColumnIndex)?.size === 1) {
        assignments.push({ field, sourceColumnIndex, matchType: 'synonym' });
      } else if (fieldSpec && !fieldSpec.required) {
        ambiguousOptional.push(field);
      }
    }

    const requiredSpecs = REGISTRY_IMPORT_COLUMN_SPECS.filter(
      (item) => item.required,
    );
    const optionalSpecs = REGISTRY_IMPORT_COLUMN_SPECS.filter(
      (item) => !item.required,
    );
    const reviewRequiredFields = requiredSpecs
      .filter((item) => {
        const count = canonicalCounts.get(item.field) ?? 0;
        return item.field === 'unitPriceActual'
          ? count === 0 || count > 2
          : count !== 1;
      })
      .map((item) => item.field);
    const assignmentFields = new Set(assignments.map((item) => item.field));
    const unresolvedRequiredFields = requiredSpecs
      .filter((item) => !assignmentFields.has(item.field))
      .map((item) => item.field);
    const unresolvedOptionalFields = optionalSpecs
      .filter((item) => !assignmentFields.has(item.field))
      .map((item) => item.field);
    const knownHeaders = new Set([
      ...REGISTRY_IMPORT_ALL_COLUMN_SPECS.map((item) => normalize(item.header)),
      ...REGISTRY_IMPORT_COLUMN_SPECS.flatMap((item) =>
        item.synonyms.map(normalize),
      ),
      ...REGISTRY_IMPORT_IGNORED_HEADERS.map(normalize),
    ]);
    const optionalCandidateSourceColumnIndices = columns
      .filter((column, index) => {
        const sampleHasValue = dataRows
          .slice(0, 5)
          .some((row) => Boolean(row[index]?.trim()));
        return (
          Boolean(column.header || sampleHasValue) &&
          !knownHeaders.has(normalizedHeaders[index])
        );
      })
      .map((column) => column.sourceColumnIndex);
    const needsUnknownColumnReview =
      optionalCandidateSourceColumnIndices.length > 0 ||
      ambiguousOptional.length > 0;
    const reviewOptionalFields = needsUnknownColumnReview
      ? [...new Set([...ambiguousOptional, ...unresolvedOptionalFields])]
      : [];
    const previewRows = dataRows
      .slice(0, 5)
      .map((row) =>
        columns.map((column) =>
          (row[column.sourceColumnIndex] ?? '').slice(0, 200),
        ),
      );

    return {
      sheetName,
      columns,
      previewRows,
      assignments,
      reviewRequiredFields,
      unresolvedRequiredFields,
      reviewOptionalFields,
      unresolvedOptionalFields,
      optionalCandidateSourceColumnIndices,
      needsReview:
        reviewRequiredFields.length > 0 ||
        unresolvedRequiredFields.length > 0 ||
        needsUnknownColumnReview,
    };
  }

  private mapRowToParsedRecord(
    row: string[],
    rowNumber: number,
    assignments: Map<string, number>,
  ): ParsedRegistryRecord {
    const record: ParsedRegistryRecord = { rowNumber };

    for (const columnSpec of REGISTRY_IMPORT_COLUMN_SPECS) {
      const sourceColumnIndex = assignments.get(columnSpec.field);
      record[columnSpec.field] =
        sourceColumnIndex === undefined ? '' : (row[sourceColumnIndex] ?? '');
    }

    return record;
  }

  private async persistParsedRows(
    importId: string,
    userId: string,
    attemptId: string,
    parsedRows: ParsedRegistryRecord[],
  ): Promise<string[]> {
    const operationFingerprints = new Set<string>();

    for (
      let index = 0;
      index < parsedRows.length;
      index += REGISTRY_IMPORT_INSERT_BATCH_SIZE
    ) {
      const batch: RegistryRecordCreateInputDraft[] = [];
      for (const row of parsedRows.slice(
        index,
        index + REGISTRY_IMPORT_INSERT_BATCH_SIZE,
      )) {
        const record = this.toRegistryRecordCreateManyInputDraft(
          importId,
          userId,
          row,
        );
        operationFingerprints.add(record.operationFingerprint);
        batch.push(record);
      }

      if (batch.length === 0) continue;

      const persisted =
        await this.registryImportRepository.createRecordsForAttempt(
          importId,
          attemptId,
          batch,
        );
      if (!persisted)
        throw new Error('Registry import attempt is no longer current.');
    }

    return [...operationFingerprints];
  }

  private toRegistryRecordCreateManyInputDraft(
    importId: string,
    userId: string,
    row: ParsedRegistryRecord,
  ): RegistryRecordCreateInputDraft {
    const sellerTaxNumber = this.toOptionalNumericIdentifier(
      row.sellerTaxNumber,
    );
    const buyerTaxNumber = this.toOptionalNumericIdentifier(row.buyerTaxNumber);
    const sellerName = this.toOptionalString(row.sellerName);
    const buyerRegionCode = this.toOptionalString(row.buyerRegionCode);
    const buyerName = this.toOptionalString(row.buyerName);
    const invoiceDate = this.toOptionalDate(row.invoiceDate);
    const unitPriceActual = this.toOptionalDecimal(row.unitPriceActual);
    const supplyAmountWithoutVat = this.toOptionalDecimal(
      row.supplyAmountWithoutVat,
    );
    const vatAmount = this.toOptionalDecimal(row.vatAmount);
    const itemDescription = this.toOptionalString(row.itemDescription);
    const unitName = this.toOptionalString(row.unitName);
    const quantity = this.toOptionalDecimal(row.quantity);
    const uktzedCode = this.normalizeUktzedCode(row.uktzedCode);
    const operationFingerprint = this.buildOperationFingerprint({
      sellerTaxNumber,
      sellerName,
      buyerRegionCode,
      buyerTaxNumber,
      buyerName,
      invoiceDate,
      itemDescription,
      uktzedCode,
      unitName,
      quantity,
      unitPriceActual,
      supplyAmountWithoutVat,
      vatAmount,
    });

    return {
      id: randomUUID(),
      userId,
      importId,
      rowNumber: row.rowNumber,
      importRowKey: String(row.rowNumber),
      sellerTaxNumber,
      sellerName,
      buyerRegionCode,
      buyerTaxNumber,
      buyerName,
      invoiceDate,
      itemDescription,
      uktzedCode,
      unitName,
      quantity,
      unitPriceActual,
      supplyAmountWithoutVat,
      vatAmount,
      operationFingerprint,
      duplicateGroupKey: operationFingerprint,
      isCanonical: false,
    };
  }

  private getNormalizedDataRows(
    rows: (string | number | boolean | Date | null)[][],
  ): string[][] {
    const normalizedRows: string[][] = [];
    for (const row of rows) {
      let lastNonEmptyCellIndex = -1;
      for (let index = 0; index < row.length; index += 1) {
        const value = this.normalizeCellValue(row[index]);
        row[index] = value;
        if (value.length > 0) lastNonEmptyCellIndex = index;
      }
      if (lastNonEmptyCellIndex < 0) continue;
      row.length = lastNonEmptyCellIndex + 1;
      normalizedRows.push(row as string[]);
    }
    return normalizedRows;
  }

  private getHeaderRowIndex(
    rows: (string | number | boolean | Date | null)[][],
  ): number {
    return rows.findIndex((row) =>
      row.some((value) => this.normalizeCellValue(value).length > 0),
    );
  }

  private normalizeCellValue(
    value: string | number | boolean | Date | null | undefined,
  ): string {
    if (value === null || value === undefined) {
      return '';
    }

    if (value instanceof Date) {
      return Number.isNaN(value.getTime())
        ? ''
        : value.toISOString().slice(0, 10);
    }

    return String(value)
      .replace(/^\uFEFF/u, '')
      .trim();
  }

  private toOptionalString(value: string | undefined): string | null {
    const normalized = value?.normalize('NFC').trim();

    return normalized ? normalized : null;
  }

  private normalizeWhitespace(value: string): string {
    return value.replace(/\s+/gu, ' ').trim();
  }

  private toOptionalNumericIdentifier(
    value: string | undefined,
  ): string | null {
    const normalized = this.toOptionalString(value);

    if (!normalized) {
      return null;
    }

    return this.normalizeScientificNotation(normalized) ?? normalized;
  }

  private normalizeScientificNotation(value: string): string | null {
    const compact = value.replaceAll(' ', '').replace(',', '.');
    const match = /^([+-]?\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/u.exec(compact);

    if (!match) {
      return null;
    }

    const [, integerPart, fractionalPart = '', exponentRaw] = match;
    const exponent = Number.parseInt(exponentRaw, 10);

    if (Number.isNaN(exponent)) {
      return null;
    }

    const sign = integerPart.startsWith('-') ? '-' : '';
    const unsignedIntegerPart =
      integerPart.startsWith('-') || integerPart.startsWith('+')
        ? integerPart.slice(1)
        : integerPart;
    const digits = `${unsignedIntegerPart}${fractionalPart}`;
    const decimalShift = exponent - fractionalPart.length;

    if (decimalShift < 0) {
      const decimalPosition = digits.length + decimalShift;

      if (decimalPosition <= 0) {
        return null;
      }

      const integerDigits = digits.slice(0, decimalPosition);
      const fractionalDigits = digits
        .slice(decimalPosition)
        .replace(/0+$/u, '');

      return fractionalDigits.length > 0 ? null : `${sign}${integerDigits}`;
    }

    return `${sign}${digits}${'0'.repeat(decimalShift)}`;
  }

  private toOptionalDecimal(value: string | undefined): string | null {
    const normalized = this.toOptionalString(value);

    if (!normalized) {
      return null;
    }

    const decimal = normalized.replaceAll(' ', '').replace(',', '.');

    if (!/^-?\d+(?:\.\d+)?$/u.test(decimal)) {
      return null;
    }

    return this.normalizeDecimalString(decimal);
  }

  private toOptionalInt(value: string | undefined): number | null {
    const normalized = this.toOptionalString(value);

    if (!normalized) {
      return null;
    }

    const integer = Number.parseInt(normalized.replaceAll(' ', ''), 10);

    return Number.isNaN(integer) ? null : integer;
  }

  private toOptionalBoolean(value: string | undefined): boolean | null {
    const normalized = this.toOptionalString(value)?.toLowerCase();

    if (!normalized) {
      return null;
    }

    if (['1', 'true', 'yes', 'y', 'так', 'т'].includes(normalized)) {
      return true;
    }

    if (['0', 'false', 'no', 'n', 'ні', 'н'].includes(normalized)) {
      return false;
    }

    return null;
  }

  private toOptionalDate(value: string | undefined): Date | null {
    const normalized = this.toOptionalString(value);

    if (!normalized) {
      return null;
    }

    const dotSeparatedMatch = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/u.exec(
      normalized,
    );

    if (dotSeparatedMatch) {
      const [, day, month, year] = dotSeparatedMatch;
      const date = new Date(
        Date.UTC(Number(year), Number(month) - 1, Number(day)),
      );

      return Number.isNaN(date.getTime()) ? null : date;
    }

    const isoSeparatedMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/u.exec(normalized);

    if (isoSeparatedMatch) {
      const [, year, month, day] = isoSeparatedMatch;
      const date = new Date(
        Date.UTC(Number(year), Number(month) - 1, Number(day)),
      );

      return Number.isNaN(date.getTime()) ? null : date;
    }

    return null;
  }

  private normalizeUktzedCode(value: string | undefined): string | null {
    const normalized = this.toOptionalString(value);

    if (!normalized) {
      return null;
    }

    return this.normalizeWhitespace(normalized).replace(/\.0+$/u, '');
  }

  private normalizeDecimalString(value: string): string {
    return new Prisma.Decimal(value).toFixed();
  }

  private formatDateForFingerprint(value: Date | null): string {
    if (!value) {
      return '';
    }

    return value.toISOString().slice(0, 10);
  }

  private normalizeTextForFingerprint(value: string | null): string {
    return value ? this.normalizeWhitespace(value.normalize('NFC')) : '';
  }

  private normalizeNumericForFingerprint(value: string | null): string {
    return value ? this.normalizeDecimalString(value) : '';
  }

  private buildOperationFingerprint(parts: {
    sellerTaxNumber: string | null;
    sellerName: string | null;
    buyerRegionCode: string | null;
    buyerTaxNumber: string | null;
    buyerName: string | null;
    invoiceDate: Date | null;
    itemDescription: string | null;
    uktzedCode: string | null;
    unitName: string | null;
    quantity: string | null;
    unitPriceActual: string | null;
    supplyAmountWithoutVat: string | null;
    vatAmount: string | null;
  }): string {
    const fingerprintPayload = JSON.stringify([
      'registry-row-v2',
      this.normalizeTextForFingerprint(parts.sellerTaxNumber),
      this.normalizeTextForFingerprint(parts.sellerName),
      this.normalizeTextForFingerprint(parts.buyerRegionCode),
      this.normalizeTextForFingerprint(parts.buyerTaxNumber),
      this.normalizeTextForFingerprint(parts.buyerName),
      this.formatDateForFingerprint(parts.invoiceDate),
      this.normalizeTextForFingerprint(parts.itemDescription),
      this.normalizeTextForFingerprint(parts.uktzedCode),
      this.normalizeTextForFingerprint(parts.unitName),
      this.normalizeNumericForFingerprint(parts.quantity),
      this.normalizeNumericForFingerprint(parts.unitPriceActual),
      this.normalizeNumericForFingerprint(parts.supplyAmountWithoutVat),
      this.normalizeNumericForFingerprint(parts.vatAmount),
    ]);

    return createHash('sha256')
      .update(fingerprintPayload, 'utf8')
      .digest('hex');
  }

  private buildRegistryRecordWhere(
    query: ListRegistryRecordsQueryDto,
  ): Prisma.RegistryRecordWhereInput {
    return {
      sellerRegionCode: this.exactFilter(query.sellerRegionCode),
      sellerDistrictCode: this.exactFilter(query.sellerDistrictCode),
      sellerIpn: this.exactFilter(query.sellerIpn),
      sellerName: this.containsFilter(query.sellerName),
      buyerRegionCode: this.exactFilter(query.buyerRegionCode),
      buyerDistrictCode: this.exactFilter(query.buyerDistrictCode),
      buyerIpn: this.exactFilter(query.buyerIpn),
      buyerName: this.containsFilter(query.buyerName),
      itemDescription: this.containsFilter(query.itemDescription),
      uktzedCode: this.exactFilter(query.uktzedCode),
      unitName: this.containsFilter(query.unitName),
      invoiceDate: this.buildInvoiceDateRange(
        query.invoiceDateFrom,
        query.invoiceDateTo,
      ),
    };
  }

  private buildRegistryImportWhere(
    query: ListRegistryImportsQueryDto,
  ): Prisma.RegistryImportWhereInput {
    return {
      status: query.status,
      originalFileName: query.search
        ? {
            contains: query.search.trim(),
            mode: 'insensitive',
          }
        : undefined,
    };
  }

  private buildRegistryRecordOrderBy(
    sortBy: 'invoiceDate' | 'sellerName' | 'buyerName' | 'createdAt',
    sortOrder: 'asc' | 'desc',
  ): Prisma.RegistryRecordOrderByWithRelationInput {
    switch (sortBy) {
      case 'sellerName':
        return { sellerName: sortOrder };
      case 'buyerName':
        return { buyerName: sortOrder };
      case 'createdAt':
        return { createdAt: sortOrder };
      case 'invoiceDate':
      default:
        return { invoiceDate: sortOrder };
    }
  }

  private exactFilter(
    value: string | undefined,
  ): Prisma.StringFilter | undefined {
    const normalized = this.toOptionalString(value);

    return normalized ? { equals: normalized } : undefined;
  }

  private containsFilter(
    value: string | undefined,
  ): Prisma.StringFilter | undefined {
    const normalized = this.toOptionalString(value);

    return normalized
      ? {
          contains: normalized,
          mode: 'insensitive',
        }
      : undefined;
  }

  private buildInvoiceDateRange(
    from: string | undefined,
    to: string | undefined,
  ): Prisma.DateTimeFilter | undefined {
    const fromDate = this.toOptionalDate(from);
    const toDate = this.toOptionalDate(to);

    if (!fromDate && !toDate) {
      return undefined;
    }

    return {
      gte: fromDate ?? undefined,
      lte: toDate ?? undefined,
    };
  }

  private toRegistryRecordItemDto(
    item: RegistryRecordListItem,
  ): RegistryRecordItemDto {
    return {
      id: item.id,
      importId: item.importId,
      rowNumber: item.rowNumber,
      sellerRegionCode: item.sellerRegionCode,
      sellerDistrictCode: item.sellerDistrictCode,
      sellerIpn: item.sellerIpn,
      sellerName: item.sellerName,
      buyerRegionCode: item.buyerRegionCode,
      buyerDistrictCode: item.buyerDistrictCode,
      buyerIpn: item.buyerIpn,
      buyerName: item.buyerName,
      invoiceDate: item.invoiceDate,
      itemDescription: item.itemDescription,
      uktzedCode: item.uktzedCode,
      unitName: item.unitName,
      unitPriceActual: item.unitPriceActual?.toString() ?? null,
      createdAt: item.createdAt,
    };
  }

  private toRegistryImportItemDto(
    importRecord: RegistryImportRecord,
    duplicateRowCount: number | null = null,
    savedRowCount: number | null = null,
  ): RegistryImportItemDto {
    const sizeBytes = Number(importRecord.fileSizeBytes);
    const validFields = new Set<string>(
      REGISTRY_IMPORT_COLUMN_SPECS.map((spec) => spec.field),
    );
    const remainingSeconds = importRecord.mappingExpiresAt
      ? Math.max(
          0,
          Math.ceil(
            (importRecord.mappingExpiresAt.getTime() - Date.now()) / 1000,
          ),
        )
      : null;

    return {
      id: importRecord.id,
      fileName: importRecord.originalFileName,
      fileType: this.resolveRegistryImportFileType(
        importRecord.originalFileName,
      ),
      status: this.toDtoStatus(importRecord.status),
      sizeBytes,
      sizeMb: Number((sizeBytes / (1024 * 1024)).toFixed(1)),
      fileSizeBytes: sizeBytes,
      fileSizeMb: Number((sizeBytes / (1024 * 1024)).toFixed(1)),
      rowCount: importRecord.rowCount,
      duplicateRowCount,
      savedRowCount,
      errorMessage: importRecord.errorMessage,
      createdAt: importRecord.createdAt,
      startedAt: importRecord.startedAt,
      finishedAt: importRecord.finishedAt,
      mappingRevision: importRecord.mappingRevision,
      requiresMapping:
        importRecord.status === PrismaRegistryImportStatus.awaiting_mapping,
      reviewRequiredFields: this.readJsonArray<string>(
        importRecord.reviewRequiredFields,
      ).filter((field) => validFields.has(field)),
      unresolvedRequiredFields: this.readJsonArray<string>(
        importRecord.unresolvedRequiredFields,
      ).filter((field) => validFields.has(field)),
      reviewOptionalFields: [],
      unresolvedOptionalFields: [],
      optionalCandidateSourceColumnIndices: this.readJsonArray<number>(
        importRecord.optionalCandidateSourceColumnIndices,
      ),
      mappingExpiresAt: importRecord.mappingExpiresAt ?? null,
      mappingRemainingSeconds: remainingSeconds,
      failureCode: importRecord.failureCode ?? null,
    };
  }

  private parseSpreadsheetRows(
    file: UploadedRegistryImportFile,
    additionalDateColumnIndexes: number[] = [],
    preferredCsvEncoding: string | null = null,
    onlyAssignedXlsxDateColumns = false,
  ): ParsedWorkbook {
    if (!file.buffer) {
      throw new Error('The uploaded file payload is unavailable.');
    }
    const fileType = this.resolveRegistryImportFileType(file.originalname);

    if (fileType === RegistryImportFileType.CSV) {
      return this.parseCsvRows(file.buffer, preferredCsvEncoding);
    }

    const workbook = read(file.buffer, {
      type: 'buffer',
      cellDates: false,
      dense: true,
    });
    const firstSheetName = workbook.SheetNames[0] ?? null;

    if (!firstSheetName) {
      return {
        firstSheetName: null,
        rows: [],
        sourceEncoding: null,
      };
    }

    const firstSheet = workbook.Sheets[firstSheetName];
    const rows = utils.sheet_to_json<
      (string | number | boolean | Date | null)[]
    >(firstSheet, {
      header: 1,
      raw: true,
      defval: null,
      blankrows: false,
    });
    const worksheetReference = (firstSheet as { '!ref'?: string })['!ref'];
    const worksheetRangeStart = worksheetReference
      ? utils.decode_range(worksheetReference).s
      : { r: 0, c: 0 };
    const worksheetRange = worksheetReference
      ? utils.decode_range(worksheetReference)
      : null;
    const worksheetRowIndexes = worksheetRange
      ? this.getSheetToJsonRowIndexes(
          firstSheet,
          worksheetRange.s.r,
          worksheetRange.e.r,
          worksheetRange.s.c,
          worksheetRange.e.c,
        )
      : rows.map((_, index) => index);

    this.normalizeXlsxDateColumns(
      firstSheet,
      rows,
      additionalDateColumnIndexes,
      !onlyAssignedXlsxDateColumns,
      worksheetRangeStart.c,
      this.getHeaderRowIndex(rows),
      worksheetRowIndexes,
    );

    return {
      firstSheetName,
      rows,
      sourceEncoding: null,
    };
  }

  private parseCsvRows(
    buffer: Buffer,
    preferredEncoding: string | null = null,
  ): ParsedWorkbook {
    let utf8Text: string | null = null;
    try {
      utf8Text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
      // Invalid UTF-8 is expected for some Windows-1251 exports.
    }

    if (preferredEncoding === 'windows-1251') {
      return this.parseCsvRowsFromText(
        new TextDecoder('windows-1251').decode(buffer),
        'windows-1251',
      );
    }
    if (preferredEncoding === 'utf8' && utf8Text !== null) {
      return this.parseCsvRowsFromText(utf8Text, 'utf8');
    }

    const candidates: ParsedWorkbook[] = [];
    if (utf8Text !== null)
      candidates.push(this.parseCsvRowsFromText(utf8Text, 'utf8'));
    candidates.push(
      this.parseCsvRowsFromText(
        new TextDecoder('windows-1251').decode(buffer),
        'windows-1251',
      ),
    );

    return candidates.reduce((best, candidate) =>
      this.getHeaderMatchScore(candidate.rows) >
      this.getHeaderMatchScore(best.rows)
        ? candidate
        : best,
    );
  }

  private parseCsvRowsFromText(
    csvText: string,
    sourceEncoding: CsvSourceEncoding,
  ): ParsedWorkbook {
    const delimiter = this.detectCsvDelimiter(csvText);
    const workbook = read(csvText, {
      type: 'string',
      dense: true,
      FS: delimiter,
      // Preserve CSV cells exactly as provided. Letting xlsx coerce values here
      // rewrites dd.mm.yyyy dates into locale-like m/d/yy strings.
      raw: true,
      codepage: 65001,
    });
    const firstSheetName = workbook.SheetNames[0] ?? null;

    if (!firstSheetName) {
      return {
        firstSheetName: null,
        rows: [],
        sourceEncoding,
      };
    }

    const firstSheet = workbook.Sheets[firstSheetName];
    const rows = utils.sheet_to_json<
      (string | number | boolean | Date | null)[]
    >(firstSheet, {
      header: 1,
      raw: true,
      defval: null,
      blankrows: false,
    });

    return {
      firstSheetName,
      rows,
      sourceEncoding,
    };
  }

  private getHeaderMatchScore(
    rows: (string | number | boolean | Date | null)[][],
  ): number {
    const headerRow =
      rows[0]?.map((value) => this.normalizeCellValue(value)) ?? [];
    let score = 0;

    const normalize = (value: string) =>
      value
        .normalize('NFC')
        .replace(/^\uFEFF/u, '')
        .trim()
        .replace(/\s+/gu, ' ')
        .replace(/[’‘`]/gu, "'")
        .toLocaleLowerCase('uk-UA');
    for (const columnSpec of REGISTRY_IMPORT_COLUMN_SPECS) {
      const occurrences = headerRow.filter(
        (header) => normalize(header) === normalize(columnSpec.header),
      ).length;
      const matched = headerRow.some(
        (header) =>
          normalize(header) === normalize(columnSpec.header) ||
          columnSpec.synonyms.some(
            (synonym) => normalize(header) === normalize(synonym),
          ),
      );

      if (columnSpec.field === 'unitPriceActual' ? occurrences > 0 : matched) {
        score += 1;
      }
    }

    return score;
  }

  private normalizeXlsxDateColumns(
    sheet: unknown,
    rows: (string | number | boolean | Date | null)[][],
    additionalDateColumnIndexes: number[] = [],
    includeHeaderDateColumns = true,
    firstWorksheetColumnIndex = 0,
    headerRowIndex = 0,
    worksheetRowIndexes: number[] = [],
  ): void {
    if (rows.length === 0 || headerRowIndex < 0) {
      return;
    }

    const headerRow =
      rows[headerRowIndex]?.map((value) => this.normalizeCellValue(value)) ??
      [];
    const dateColumnIndexes = new Set<number>();
    if (includeHeaderDateColumns) {
      headerRow.forEach((header, index) => {
        const normalized = header
          .normalize('NFC')
          .trim()
          .replace(/\s+/gu, ' ')
          .toLocaleLowerCase('uk-UA');
        if (normalized === 'дата виписки' || normalized === 'дата реєстрації')
          dateColumnIndexes.add(index);
      });
    }
    additionalDateColumnIndexes.forEach((index) =>
      dateColumnIndexes.add(index),
    );

    if (dateColumnIndexes.size === 0) {
      return;
    }

    rows.slice(headerRowIndex + 1).forEach((row, rowOffset) => {
      const physicalRowIndex =
        worksheetRowIndexes[headerRowIndex + rowOffset + 1];
      if (physicalRowIndex === undefined) return;
      const denseRow = this.getDenseWorksheetRow(sheet, physicalRowIndex);

      if (!denseRow) {
        return;
      }

      for (const columnIndex of dateColumnIndexes) {
        const normalizedDate = this.normalizeWorksheetDateCell(
          denseRow[firstWorksheetColumnIndex + columnIndex],
          row[columnIndex] ?? null,
        );

        if (normalizedDate) {
          row[columnIndex] = normalizedDate;
        }
      }
    });
  }

  private getSheetToJsonRowIndexes(
    sheet: unknown,
    firstRowIndex: number,
    lastRowIndex: number,
    firstColumnIndex: number,
    lastColumnIndex: number,
  ): number[] {
    const indexes: number[] = [];
    for (
      let rowIndex = firstRowIndex;
      rowIndex <= lastRowIndex;
      rowIndex += 1
    ) {
      const row = this.getDenseWorksheetRow(sheet, rowIndex);
      if (!row) continue;
      let isEmpty = true;
      for (
        let columnIndex = firstColumnIndex;
        columnIndex <= lastColumnIndex;
        columnIndex += 1
      ) {
        const cell = this.toDenseWorksheetCell(row[columnIndex]);
        if (!cell?.t) continue;
        let value = cell.v;
        if (cell.t === 'z') {
          if (value == null) value = null;
          else continue;
        } else if (cell.t === 'e') {
          value = value === 0 ? null : undefined;
        }
        if (value !== null && value !== undefined) {
          isEmpty = false;
          break;
        }
      }
      if (!isEmpty) indexes.push(rowIndex);
    }
    return indexes;
  }

  private getDenseWorksheetRow(
    sheet: unknown,
    rowIndex: number,
  ): unknown[] | null {
    if (!Array.isArray(sheet)) {
      return null;
    }

    const row: unknown = sheet[rowIndex];

    return Array.isArray(row) ? row : null;
  }

  private normalizeWorksheetDateCell(
    cell: unknown,
    fallbackValue: string | number | boolean | Date | null,
  ): string | null {
    const denseCell = this.toDenseWorksheetCell(cell);

    if (denseCell?.t === 'e') {
      return null;
    }

    if (denseCell?.t === 'n' && typeof denseCell.v === 'number') {
      const parsedDate = this.parseExcelSerialDate(denseCell.v);

      if (parsedDate) {
        return parsedDate;
      }
    }

    const displayedDate = denseCell?.w
      ? this.parseExcelDisplayedDate(denseCell.w)
      : null;

    if (displayedDate) {
      return displayedDate;
    }

    if (typeof fallbackValue === 'string') {
      return this.parseExcelDisplayedDate(fallbackValue) ?? fallbackValue;
    }

    return null;
  }

  private toDenseWorksheetCell(cell: unknown): DenseWorksheetCell | null {
    if (!cell || typeof cell !== 'object' || Array.isArray(cell)) {
      return null;
    }

    const { t, v, w } = cell as {
      t?: unknown;
      v?: unknown;
      w?: unknown;
    };

    return {
      t: typeof t === 'string' ? t : undefined,
      v,
      w: typeof w === 'string' ? w : undefined,
    };
  }

  private parseExcelSerialDate(serial: number): string | null {
    if (!Number.isFinite(serial)) {
      return null;
    }

    const wholeDays = Math.floor(serial);
    const excelEpochUtc = Date.UTC(1899, 11, 30);
    const date = new Date(excelEpochUtc + wholeDays * 24 * 60 * 60 * 1000);

    if (Number.isNaN(date.getTime())) {
      return null;
    }

    return this.buildIsoDateString(
      date.getUTCFullYear(),
      date.getUTCMonth() + 1,
      date.getUTCDate(),
    );
  }

  private parseExcelDisplayedDate(value: string): string | null {
    const normalized = value.trim();
    const match =
      /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/u.exec(
        normalized,
      );

    if (!match) {
      return null;
    }

    const [, monthRaw, dayRaw, yearRaw] = match;
    const yearNumber = Number(yearRaw);
    const year =
      yearRaw.length === 2
        ? yearNumber >= 70
          ? 1900 + yearNumber
          : 2000 + yearNumber
        : yearNumber;

    return this.buildIsoDateString(year, Number(monthRaw), Number(dayRaw));
  }

  private buildIsoDateString(
    year: number,
    month: number,
    day: number,
  ): string | null {
    if (
      !Number.isInteger(year) ||
      !Number.isInteger(month) ||
      !Number.isInteger(day) ||
      month < 1 ||
      month > 12 ||
      day < 1 ||
      day > 31
    ) {
      return null;
    }

    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  private detectCsvDelimiter(csvText: string): string {
    const firstNonEmptyLine =
      csvText
        .split(/\r?\n/u)
        .map((line) => line.trim())
        .find((line) => line.length > 0) ?? '';
    const candidates = [';', ',', '\t'] as const;
    let bestDelimiter = ';';
    let bestScore = -1;

    for (const candidate of candidates) {
      const score = firstNonEmptyLine.split(candidate).length;

      if (score > bestScore) {
        bestScore = score;
        bestDelimiter = candidate;
      }
    }

    return bestDelimiter;
  }

  private resolveRegistryImportFileType(
    fileName: string,
  ): RegistryImportFileType {
    return fileName.toLowerCase().endsWith('.csv')
      ? RegistryImportFileType.CSV
      : RegistryImportFileType.XLSX;
  }

  private toDtoStatus(
    status: PrismaRegistryImportStatus,
  ): RegistryImportStatus {
    switch (status) {
      case PrismaRegistryImportStatus.queued:
        return RegistryImportStatus.Queued;
      case PrismaRegistryImportStatus.processing:
        return RegistryImportStatus.Processing;
      case PrismaRegistryImportStatus.awaiting_mapping:
        return RegistryImportStatus.AwaitingMapping;
      case PrismaRegistryImportStatus.completed:
        return RegistryImportStatus.Completed;
      case PrismaRegistryImportStatus.failed:
        return RegistryImportStatus.Failed;
    }
  }
}
