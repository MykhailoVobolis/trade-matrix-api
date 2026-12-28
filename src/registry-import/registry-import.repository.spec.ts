import { RegistryImportStatus } from '@prisma/client';
import {
  REGISTRY_IMPORT_ADMISSION_TRANSACTION_OPTIONS,
  REGISTRY_IMPORT_PERSISTENCE_TRANSACTION_OPTIONS,
} from './constants/registry-import.constants';
import { RegistryImportRepository } from './registry-import.repository';

type RepositoryInternals = {
  lockCanonicalReconciliation(tx: never, userId: string): Promise<number>;
  reconcileCanonicalRecordsInTransaction(
    tx: never,
    userId: string,
    operationFingerprints: string[],
    currentImportId?: string,
  ): Promise<void>;
};

describe('RegistryImportRepository admission and worker fencing', () => {
  it('clears partial legacy rows and advances only the active processing attempt to dictionary v2', async () => {
    const transaction = {
      $queryRaw: jest.fn().mockResolvedValue([
        {
          status: RegistryImportStatus.processing,
          processing_attempt_id: 'attempt-2',
          dictionary_version: '1',
        },
      ]),
      registryRecord: { deleteMany: jest.fn().mockResolvedValue({ count: 2 }) },
      registryImport: {
        update: jest.fn().mockResolvedValue({ id: 'import-1' }),
      },
    };
    const prisma = {
      $transaction: jest.fn((work: (tx: typeof transaction) => unknown) =>
        Promise.resolve(work(transaction)),
      ),
    };
    const repository = new RegistryImportRepository(prisma as never);

    await expect(
      repository.prepareProcessingAttemptForDictionaryVersion(
        'import-1',
        'user-1',
        'attempt-2',
        '2',
        [{ field: 'sellerName', sourceColumnIndex: 1, matchType: 'canonical' }],
      ),
    ).resolves.toBe(true);

    expect(transaction.registryRecord.deleteMany).toHaveBeenCalledWith({
      where: { importId: 'import-1' },
    });
    expect(transaction.registryImport.update).toHaveBeenCalledWith({
      where: { id: 'import-1' },
      data: {
        dictionaryVersion: '2',
        assignments: [
          { field: 'sellerName', sourceColumnIndex: 1, matchType: 'canonical' },
        ],
      },
    });
    expect(prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      REGISTRY_IMPORT_PERSISTENCE_TRANSACTION_OPTIONS,
    );
  });

  it('bounds mapping expiry work and scopes request-triggered cleanup to one user', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const repository = new RegistryImportRepository({
      registryImport: { findMany },
    } as never);
    const now = new Date('2026-12-27T12:00:00.000Z');

    await repository.expireMappings(now, 'user-1');

    expect(findMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        status: RegistryImportStatus.awaiting_mapping,
        mappingExpiresAt: { lte: now },
      },
      select: { id: true },
      orderBy: { mappingExpiresAt: 'asc' },
      take: 100,
    });
  });

  it('refreshes an awaiting mapping policy without extending its original deadline', async () => {
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    let updatedData: Record<string, unknown> | undefined;
    const update = jest.fn((args: { data: Record<string, unknown> }) => {
      updatedData = args.data;
      return Promise.resolve({ id: 'import-1' });
    });
    const transaction = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      $queryRaw: jest.fn().mockResolvedValue([
        {
          status: RegistryImportStatus.awaiting_mapping,
          mapping_revision: 3,
          mapping_expires_at: expiresAt,
          dictionary_version: '1',
          failure_code: null,
        },
      ]),
      registryImport: {
        findFirst: jest.fn().mockResolvedValue({ contentHash: 'same-hash' }),
        update,
      },
    };
    const prisma = {
      $transaction: jest.fn((work: (tx: typeof transaction) => unknown) =>
        Promise.resolve(work(transaction)),
      ),
    };
    const repository = new RegistryImportRepository(prisma as never);

    await expect(
      repository.refreshAwaitingMappingPolicy('import-1', 'user-1', 3, {
        assignments: [{ field: 'sellerName', sourceColumnIndex: 0 }],
        reviewRequiredFields: ['sellerName'],
        unresolvedRequiredFields: [],
        dictionaryVersion: '2',
      }),
    ).resolves.toBe('refreshed');

    expect(update).toHaveBeenCalledWith({
      where: { id: 'import-1' },
      data: {
        mappingRevision: { increment: 1 },
        dictionaryVersion: '2',
        assignments: [{ field: 'sellerName', sourceColumnIndex: 0 }],
        reviewRequiredFields: ['sellerName'],
        unresolvedRequiredFields: [],
        reviewOptionalFields: [],
        unresolvedOptionalFields: [],
      },
    });
    expect(updatedData).not.toHaveProperty('mappingExpiresAt');
    expect(prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      REGISTRY_IMPORT_ADMISSION_TRANSACTION_OPTIONS,
    );
  });

  it('reports expiry when cleanup wins a legacy mapping policy refresh race', async () => {
    const transaction = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      $queryRaw: jest.fn().mockResolvedValue([
        {
          status: RegistryImportStatus.failed,
          mapping_revision: 3,
          mapping_expires_at: new Date(Date.now() - 1),
          dictionary_version: '1',
          failure_code: 'MAPPING_EXPIRED',
        },
      ]),
      registryImport: {
        findFirst: jest.fn().mockResolvedValue({ contentHash: 'same-hash' }),
        update: jest.fn(),
      },
    };
    const prisma = {
      $transaction: jest.fn((work: (tx: typeof transaction) => unknown) =>
        Promise.resolve(work(transaction)),
      ),
    };
    const repository = new RegistryImportRepository(prisma as never);

    await expect(
      repository.refreshAwaitingMappingPolicy('import-1', 'user-1', 3, {
        assignments: [],
        reviewRequiredFields: [],
        unresolvedRequiredFields: [],
        dictionaryVersion: '2',
      }),
    ).resolves.toBe('expired');
    expect(transaction.registryImport.update).not.toHaveBeenCalled();
  });

  it('lists imports only from the requesting user’s data space', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const repository = new RegistryImportRepository({
      registryImport: { findMany },
    } as never);

    await repository.listImports({
      userId: 'user-1',
      where: {},
      skip: 0,
      take: 10,
    });

    expect(findMany).toHaveBeenCalledWith({
      where: { userId: 'user-1' },
      skip: 0,
      take: 10,
      orderBy: { createdAt: 'desc' },
    });
  });

  it('serializes import deletion and reconciles the remaining canonical rows', async () => {
    const calls: string[] = [];
    const transaction = {
      $queryRaw: jest.fn().mockImplementation(() => {
        calls.push('lock-import-parent');
        return Promise.resolve([{ userId: 'user-1' }]);
      }),
      $executeRaw: jest
        .fn()
        .mockImplementation((strings: TemplateStringsArray) => {
          const query = strings.join('');
          calls.push(
            query.includes('pg_advisory_xact_lock')
              ? 'lock-canonical'
              : query.includes('UPDATE "RegistryRecord"')
                ? 'promote-canonical'
                : 'delete-noncanonical',
          );
          return Promise.resolve(0);
        }),
      registryImport: {
        delete: jest.fn().mockImplementation(() => {
          calls.push('delete-import');
          return Promise.resolve({ id: 'import-1' });
        }),
      },
      registryRecord: {
        findMany: jest.fn().mockImplementation(() => {
          calls.push('load-fingerprints');
          return Promise.resolve([{ operationFingerprint: 'fingerprint-1' }]);
        }),
      },
    };
    const prisma = {
      $transaction: jest.fn((work: (tx: typeof transaction) => unknown) =>
        Promise.resolve(work(transaction)),
      ),
    };
    const repository = new RegistryImportRepository(prisma as never);

    await expect(
      repository.deleteImportWithRecords('import-1', 'user-1'),
    ).resolves.toBeUndefined();

    expect(transaction.registryImport.delete).toHaveBeenCalledWith({
      where: { id: 'import-1' },
    });
    expect(transaction.registryRecord.findMany).toHaveBeenCalledWith({
      where: { importId: 'import-1' },
      select: { operationFingerprint: true },
      distinct: ['operationFingerprint'],
    });
    expect(calls).toEqual([
      'lock-import-parent',
      'load-fingerprints',
      'lock-canonical',
      'delete-import',
      'promote-canonical',
      'delete-noncanonical',
    ]);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('serializes canonical reconciliation for the user across worker instances', async () => {
    const lockKeys: string[] = [];
    const transaction = {
      $executeRaw: jest
        .fn()
        .mockImplementation(
          (_strings: TemplateStringsArray, ...values: unknown[]) => {
            if (typeof values[0] === 'string') lockKeys.push(values[0]);
            return Promise.resolve(0);
          },
        ),
    };
    const repository = new RegistryImportRepository({} as never);
    const internals = repository as unknown as RepositoryInternals;

    await internals.lockCanonicalReconciliation(transaction as never, 'user-1');

    expect(lockKeys).toEqual(['registry-canonical:user-1']);
  });

  it('serializes same-user file admission before checking for duplicates and creating the payload', async () => {
    const calls: string[] = [];
    const record = { id: 'import-1' };
    let createdData: Record<string, unknown> | undefined;
    const transaction = {
      $executeRaw: jest.fn().mockImplementation(() => {
        calls.push('lock');
        return Promise.resolve(0);
      }),
      registryImport: {
        findMany: jest.fn().mockImplementation(() => {
          calls.push('expired-check');
          return Promise.resolve([]);
        }),
        findFirst: jest.fn().mockImplementation(() => {
          calls.push('duplicate-check');
          return Promise.resolve(null);
        }),
        create: jest.fn((args: { data: Record<string, unknown> }) => {
          calls.push('create');
          createdData = args.data;
          return Promise.resolve(record);
        }),
      },
      registryImportPayload: {
        create: jest.fn((args: { data: Record<string, unknown> }) => {
          calls.push('create-payload');
          return Promise.resolve(args.data);
        }),
      },
    };
    const prisma = {
      $transaction: jest.fn((work: (tx: typeof transaction) => unknown) =>
        Promise.resolve(work(transaction)),
      ),
    };
    const repository = new RegistryImportRepository(prisma as never);
    const content = Buffer.from('file payload');

    const result = await repository.createImportWithPayloadUnlessDuplicate(
      {
        userId: 'user-1',
        originalFileName: 'registry.csv',
        contentHash: 'same-hash',
        fileSizeBytes: BigInt(content.length),
        status: RegistryImportStatus.queued,
      },
      content,
    );

    expect(result).toEqual({ record, duplicate: false });
    expect(calls).toEqual([
      'lock',
      'expired-check',
      'duplicate-check',
      'create',
      'create-payload',
    ]);
    expect(createdData).not.toHaveProperty('payload');
    expect(transaction.registryImportPayload.create).toHaveBeenCalledWith({
      data: { importId: record.id, content: Uint8Array.from(content) },
      select: { importId: true },
    });
    expect(prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      REGISTRY_IMPORT_ADMISSION_TRANSACTION_OPTIONS,
    );
  });

  it('keeps identical content hashes independent across user accounts', async () => {
    const lockKeys: string[] = [];
    const duplicateQueries: Record<string, unknown>[] = [];
    const transaction = {
      $executeRaw: jest
        .fn()
        .mockImplementation(
          (_strings: TemplateStringsArray, ...values: unknown[]) => {
            if (typeof values[0] === 'string') lockKeys.push(values[0]);
            return Promise.resolve(0);
          },
        ),
      registryImport: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest
          .fn()
          .mockImplementation((args: { where: Record<string, unknown> }) => {
            duplicateQueries.push(args.where);
            return Promise.resolve(null);
          }),
        create: jest
          .fn()
          .mockImplementation((args: { data: Record<string, unknown> }) =>
            Promise.resolve(args.data),
          ),
      },
    };
    const prisma = {
      $transaction: jest.fn((work: (tx: typeof transaction) => unknown) =>
        Promise.resolve(work(transaction)),
      ),
    };
    const repository = new RegistryImportRepository(prisma as never);
    const baseInput = {
      originalFileName: 'same.csv',
      contentHash: 'same-hash',
      fileSizeBytes: BigInt(10),
      status: RegistryImportStatus.queued,
    };

    for (const userId of ['user-1', 'user-2']) {
      await repository.createImportWithPayloadUnlessDuplicate({
        ...baseInput,
        userId,
      });
    }

    expect(lockKeys).toEqual(['user-1:same-hash', 'user-2:same-hash']);
    expect(duplicateQueries).toEqual([
      expect.objectContaining({ userId: 'user-1', contentHash: 'same-hash' }),
      expect.objectContaining({ userId: 'user-2', contentHash: 'same-hash' }),
    ]);
  });

  it('lazily expires an old mapping and clears its payload before duplicate admission', async () => {
    const calls: string[] = [];
    const record = { id: 'new-import' };
    let duplicateQuery: Record<string, unknown> | undefined;
    const transaction = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      registryImport: {
        findMany: jest.fn().mockImplementation(() => {
          calls.push('find-expired');
          return Promise.resolve([{ id: 'expired-import' }]);
        }),
        updateMany: jest.fn().mockImplementation(() => {
          calls.push('expire');
          return Promise.resolve({ count: 1 });
        }),
        findFirst: jest.fn().mockImplementation((args: unknown) => {
          calls.push('duplicate-check');
          duplicateQuery = args as Record<string, unknown>;
          return Promise.resolve(null);
        }),
        create: jest.fn().mockImplementation(() => {
          calls.push('create');
          return Promise.resolve(record);
        }),
      },
      registryImportPayload: {
        deleteMany: jest.fn().mockImplementation(() => {
          calls.push('delete-expired-payload');
          return Promise.resolve({ count: 1 });
        }),
      },
    };
    const prisma = {
      $transaction: jest.fn((work: (tx: typeof transaction) => unknown) =>
        Promise.resolve(work(transaction)),
      ),
    };
    const repository = new RegistryImportRepository(prisma as never);

    const result = await repository.createImportWithPayloadUnlessDuplicate({
      userId: 'user-1',
      originalFileName: 'registry.csv',
      contentHash: 'same-hash',
      fileSizeBytes: 10n,
      status: RegistryImportStatus.queued,
    });

    expect(result).toEqual({ record, duplicate: false });
    expect(calls).toEqual([
      'find-expired',
      'expire',
      'delete-expired-payload',
      'duplicate-check',
      'create',
    ]);
    expect(duplicateQuery).toMatchObject({
      where: {
        OR: [
          { status: { not: RegistryImportStatus.failed } },
          { status: RegistryImportStatus.failed, failureCode: null },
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
    });
  });

  it('keeps a terminal non-expiry failure in duplicate history', async () => {
    const record = { id: 'duplicate-import' };
    const existingFailure = { id: 'failed-import' };
    let duplicateQuery: Record<string, unknown> | undefined;
    const createdData: Record<string, unknown>[] = [];
    const transaction = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      registryImport: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockImplementation((args: unknown) => {
          duplicateQuery = args as Record<string, unknown>;
          return Promise.resolve(existingFailure);
        }),
        create: jest.fn((args: { data: Record<string, unknown> }) => {
          createdData.push(args.data);
          return Promise.resolve(record);
        }),
      },
    };
    const prisma = {
      $transaction: jest.fn((work: (tx: typeof transaction) => unknown) =>
        Promise.resolve(work(transaction)),
      ),
    };
    const repository = new RegistryImportRepository(prisma as never);

    const result = await repository.createImportWithPayloadUnlessDuplicate({
      userId: 'user-1',
      originalFileName: 'registry.csv',
      contentHash: 'same-hash',
      fileSizeBytes: 10n,
      status: RegistryImportStatus.queued,
    });

    expect(result).toEqual({ record, duplicate: true });
    const query = duplicateQuery as { where: { OR: unknown[] } } | undefined;
    expect(query?.where.OR).toContainEqual({
      status: RegistryImportStatus.failed,
      failureCode: {
        notIn: ['MAPPING_EXPIRED', 'DUPLICATE_FILE', 'PAYLOAD_UNAVAILABLE'],
      },
    });
    expect(createdData[0]).toMatchObject({ failureCode: 'DUPLICATE_FILE' });
  });

  it('does not write a batch when the worker attempt token is stale', async () => {
    const transaction = {
      $queryRaw: jest.fn().mockResolvedValue([
        {
          processing_attempt_id: 'current-attempt',
          status: RegistryImportStatus.processing,
        },
      ]),
      registryRecord: { createMany: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn((work: (tx: typeof transaction) => unknown) =>
        Promise.resolve(work(transaction)),
      ),
    };
    const repository = new RegistryImportRepository(prisma as never);

    const written = await repository.createRecordsForAttempt(
      'import-1',
      'stale-attempt',
      [
        {
          id: 'record-1',
          userId: 'user-1',
          importId: 'import-1',
          rowNumber: 2,
          operationFingerprint: 'fingerprint-1',
          duplicateGroupKey: 'fingerprint-1',
        },
      ],
    );

    expect(written).toBe(false);
    expect(transaction.registryRecord.createMany).not.toHaveBeenCalled();
  });

  it('writes a current attempt batch with skipDuplicates for row-level retry idempotency', async () => {
    const input = [
      {
        id: 'record-1',
        userId: 'user-1',
        importId: 'import-1',
        importRowKey: '2',
        rowNumber: 2,
        operationFingerprint: 'fingerprint-1',
        duplicateGroupKey: 'fingerprint-1',
      },
    ];
    const transaction = {
      $queryRaw: jest.fn().mockResolvedValue([
        {
          processing_attempt_id: 'current-attempt',
          status: RegistryImportStatus.processing,
        },
      ]),
      registryRecord: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const prisma = {
      $transaction: jest.fn((work: (tx: typeof transaction) => unknown) =>
        Promise.resolve(work(transaction)),
      ),
    };
    const repository = new RegistryImportRepository(prisma as never);

    const written = await repository.createRecordsForAttempt(
      'import-1',
      'current-attempt',
      input,
    );

    expect(written).toBe(true);
    expect(transaction.registryRecord.createMany).toHaveBeenCalledWith({
      data: input,
      skipDuplicates: true,
    });
    expect(prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      REGISTRY_IMPORT_PERSISTENCE_TRANSACTION_OPTIONS,
    );
  });

  it('limits canonical candidates to completed imports and the current finalizing import', async () => {
    let queryValues: unknown[] = [];
    const transaction = {
      $executeRaw: jest
        .fn()
        .mockImplementation(
          (_strings: TemplateStringsArray, ...values: unknown[]) => {
            queryValues = values;
            return Promise.resolve(0);
          },
        ),
    };
    const repository = new RegistryImportRepository({} as never);
    const internals = repository as unknown as RepositoryInternals;

    await internals.reconcileCanonicalRecordsInTransaction(
      transaction as never,
      'user-1',
      ['fingerprint-1'],
      'current-import',
    );

    const currentImportFilter = queryValues.find(
      (value): value is { sql: string; values: unknown[] } =>
        typeof value === 'object' &&
        value !== null &&
        'sql' in value &&
        'values' in value &&
        Array.isArray(value.values) &&
        value.values.includes('current-import'),
    );
    expect(currentImportFilter?.sql).toBe('OR candidate_import."id" = ?');
    expect(currentImportFilter?.values).toContain('current-import');
  });

  it('keeps all rows from one winning import and deletes matching rows only from other imports', async () => {
    const statements: { sql: string; values: unknown[] }[] = [];
    const transaction = {
      $executeRaw: jest
        .fn()
        .mockImplementation(
          (strings: TemplateStringsArray, ...values: unknown[]) => {
            statements.push({ sql: strings.join(''), values });
            return Promise.resolve(0);
          },
        ),
    };
    const repository = new RegistryImportRepository({} as never);
    const internals = repository as unknown as RepositoryInternals;

    await internals.reconcileCanonicalRecordsInTransaction(
      transaction as never,
      'user-1',
      ['fingerprint-1'],
      'current-import',
    );

    const updateStatement = statements.find(({ sql }) =>
      sql.includes('UPDATE "RegistryRecord"'),
    );
    const deleteStatement = statements.find(({ sql }) =>
      sql.includes('DELETE FROM "RegistryRecord"'),
    );
    expect(updateStatement?.sql).toContain('SELECT DISTINCT ON');
    expect(updateStatement?.sql).toContain('candidate_record."importId"');
    expect(updateStatement?.sql).toContain(
      'record."importId" = ranked_imports."importId"',
    );
    expect(updateStatement?.sql).toContain('ROW_NUMBER() OVER');
    expect(updateStatement?.sql).toContain('candidate_record."created_at" ASC');
    expect(updateStatement?.sql).toContain(
      'PARTITION BY import_groups."userId", import_groups."operation_fingerprint"',
    );
    expect(updateStatement?.sql).toContain('ranked_imports.import_rank = 1');
    expect(deleteStatement?.sql).toContain('ranked_imports.import_rank > 1');
    expect(deleteStatement?.sql).toContain(
      'record."importId" = ranked_imports."importId"',
    );
    expect(deleteStatement?.sql).toContain('record."userId" = ');
    expect(deleteStatement?.values).toContain('user-1');
    expect(deleteStatement?.sql).toContain(
      'record."importId" = ranked_imports."importId"',
    );
  });

  it('reconciles large fingerprint sets in bounded SQL parameter batches', async () => {
    const parameterBatchSizes: number[] = [];
    const transaction = {
      $executeRaw: jest
        .fn()
        .mockImplementation(
          (strings: TemplateStringsArray, ...values: unknown[]) => {
            if (!strings.join('').includes('UPDATE "RegistryRecord"'))
              return Promise.resolve(0);
            const fingerprints = values.find(
              (value): value is { values: unknown[] } =>
                typeof value === 'object' &&
                value !== null &&
                'values' in value &&
                Array.isArray(value.values) &&
                value.values.some(
                  (item) =>
                    typeof item === 'string' && item.startsWith('fingerprint-'),
                ),
            );
            if (fingerprints)
              parameterBatchSizes.push(fingerprints.values.length);
            return Promise.resolve(0);
          },
        ),
    };
    const repository = new RegistryImportRepository({} as never);
    const internals = repository as unknown as RepositoryInternals;
    const fingerprints = Array.from(
      { length: 2501 },
      (_, index) => `fingerprint-${index}`,
    );

    await internals.reconcileCanonicalRecordsInTransaction(
      transaction as never,
      'user-1',
      fingerprints,
    );

    expect(parameterBatchSizes).toEqual([1000, 1000, 501]);
  });

  it('persists the selected CSV encoding alongside durable mapping preview', async () => {
    let updateData:
      | {
          sourceEncoding?: string;
          mappingStartedAt?: Date;
          mappingExpiresAt?: Date;
        }
      | undefined;
    const transaction = {
      registryImport: {
        updateMany: jest.fn().mockImplementation(
          (args: {
            data: {
              sourceEncoding?: string;
              mappingStartedAt?: Date;
              mappingExpiresAt?: Date;
            };
          }) => {
            updateData = args.data;
            return Promise.resolve({ count: 1 });
          },
        ),
      },
    };
    const prisma = {
      registryImport: transaction.registryImport,
    };
    const repository = new RegistryImportRepository(prisma as never);

    const mappingStartedAt = new Date('2026-12-22T12:00:00.000Z');
    const expiresAt = new Date(mappingStartedAt.getTime() + 30 * 60 * 1000);
    const saved = await repository.saveMappingAnalysis(
      'import-1',
      'attempt-1',
      {
        sourceHeaders: [
          { sourceColumnIndex: 0, header: 'custom', label: 'custom' },
        ],
        sourceEncoding: 'windows-1251',
        sheetName: 'Sheet1',
        previewRows: [['Пшениця']],
        assignments: [],
        reviewRequiredFields: [],
        unresolvedRequiredFields: [],
        reviewOptionalFields: [],
        unresolvedOptionalFields: [],
        optionalCandidateSourceColumnIndices: [],
        needsReview: true,
        mappingStartedAt,
        expiresAt,
        dictionaryVersion: '1',
      },
    );

    expect(saved).toBe(true);
    expect(updateData?.sourceEncoding).toBe('windows-1251');
    expect(updateData?.mappingStartedAt).toBe(mappingStartedAt);
    expect(updateData?.mappingExpiresAt).toBe(expiresAt);
  });

  it('recognizes mapping expiry when confirmation races with the cleanup worker', async () => {
    const calls: string[] = [];
    const transaction = {
      $executeRaw: jest.fn().mockImplementation(() => {
        calls.push('file-lock');
        return Promise.resolve(0);
      }),
      $queryRaw: jest.fn().mockResolvedValue([
        {
          id: 'import-1',
          status: RegistryImportStatus.failed,
          mapping_revision: 2,
          mapping_expires_at: new Date(Date.now() - 1),
          failure_code: 'MAPPING_EXPIRED',
        },
      ]),
      registryImport: {
        findFirst: jest.fn().mockImplementation(() => {
          calls.push('import-metadata');
          return Promise.resolve({ contentHash: 'file-hash' });
        }),
        update: jest.fn(),
      },
      registryImportPayload: { deleteMany: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn((work: (tx: typeof transaction) => unknown) =>
        Promise.resolve(work(transaction)),
      ),
    };
    const repository = new RegistryImportRepository(prisma as never);

    const outcome = await repository.updateConfirmedMapping(
      'import-1',
      'user-1',
      1,
      [],
    );

    expect(outcome).toBe('expired');
    expect(calls).toEqual(['import-metadata', 'file-lock']);
    expect(transaction.registryImport.update).not.toHaveBeenCalled();
    expect(prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      REGISTRY_IMPORT_ADMISSION_TRANSACTION_OPTIONS,
    );
  });

  it('takes the same file-hash lock before confirming a mapping', async () => {
    const calls: string[] = [];
    const transaction = {
      $executeRaw: jest.fn().mockImplementation(() => {
        calls.push('file-lock');
        return Promise.resolve(0);
      }),
      $queryRaw: jest.fn().mockImplementation(() => {
        calls.push('row-lock');
        return Promise.resolve([
          {
            id: 'import-1',
            status: RegistryImportStatus.awaiting_mapping,
            mapping_revision: 3,
            mapping_expires_at: new Date(Date.now() + 60_000),
            failure_code: null,
          },
        ]);
      }),
      registryImport: {
        findFirst: jest.fn().mockImplementation(() => {
          calls.push('import-metadata');
          return Promise.resolve({ contentHash: 'file-hash' });
        }),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const prisma = {
      $transaction: jest.fn((work: (tx: typeof transaction) => unknown) =>
        Promise.resolve(work(transaction)),
      ),
    };
    const repository = new RegistryImportRepository(prisma as never);

    const outcome = await repository.updateConfirmedMapping(
      'import-1',
      'user-1',
      3,
      [],
    );

    expect(outcome).toBe('updated');
    expect(calls).toEqual(['import-metadata', 'file-lock', 'row-lock']);
  });
});

describe('RegistryImportRepository reconciliation transaction budget', () => {
  it('fences finalization and completes all batches before marking complete and deleting payload', async () => {
    const events: string[] = [];
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([
        {
          processing_attempt_id: 'attempt',
          status: RegistryImportStatus.processing,
        },
      ]),
      $executeRaw: jest.fn().mockImplementation(() => {
        events.push('reconcile');
        return Promise.resolve(1);
      }),
      registryImport: {
        update: jest.fn().mockImplementation(() => {
          events.push('complete');
          return Promise.resolve({});
        }),
      },
      registryImportPayload: {
        deleteMany: jest.fn().mockImplementation(() => {
          events.push('payload');
          return Promise.resolve({ count: 1 });
        }),
      },
    };
    const transaction = jest.fn(
      (work: (client: typeof tx) => Promise<boolean>) => work(tx),
    );
    const repository = new RegistryImportRepository({
      $transaction: transaction,
    } as never);
    const fingerprints = Array.from({ length: 2001 }, (_, i) => `hash-${i}`);
    await expect(
      repository.finalizeAttempt(
        'import',
        'user',
        'attempt',
        2001,
        fingerprints,
      ),
    ).resolves.toBe(true);
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), {
      maxWait: 10_000,
      timeout: 120_000,
    });
    // One advisory lock and two statements per 1000-key batch.
    expect(tx.$executeRaw).toHaveBeenCalledTimes(7);
    expect(events.slice(-2)).toEqual(['complete', 'payload']);
    expect(tx.registryImport.update).toHaveBeenCalledTimes(1);
  });

  it('does not complete or clear the payload when reconciliation fails', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([
        {
          processing_attempt_id: 'attempt',
          status: RegistryImportStatus.processing,
        },
      ]),
      $executeRaw: jest.fn().mockRejectedValue(new Error('database timeout')),
      registryImport: { update: jest.fn() },
      registryImportPayload: { deleteMany: jest.fn() },
    };
    const repository = new RegistryImportRepository({
      $transaction: (work: (client: typeof tx) => Promise<boolean>) => work(tx),
    } as never);
    await expect(
      repository.finalizeAttempt('import', 'user', 'attempt', 1, ['hash']),
    ).rejects.toThrow('database timeout');
    expect(tx.registryImport.update).not.toHaveBeenCalled();
    expect(tx.registryImportPayload.deleteMany).not.toHaveBeenCalled();
  });
});
