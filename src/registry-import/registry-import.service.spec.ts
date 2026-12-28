jest.mock('@nestjs/bullmq', () => ({
  InjectQueue: () => () => undefined,
}));

import {
  BadRequestException,
  ConflictException,
  GoneException,
} from '@nestjs/common';
import { RegistryImportStatus as PrismaRegistryImportStatus } from '@prisma/client';
import { utils, write } from 'xlsx';
import { ConfirmRegistryImportMappingDto } from './dto/confirm-registry-import-mapping.dto';
import {
  REGISTRY_IMPORT_ALL_COLUMN_SPECS,
  REGISTRY_IMPORT_COLUMN_SPECS,
} from './constants/registry-import.constants';
import { RegistryImportService } from './registry-import.service';
import { ParsedRegistryRecord } from './types/parsed-registry-record.type';
import { UploadedRegistryImportFile } from './types/registry-import-file.type';

type MappingAnalysis = {
  assignments: {
    field: string;
    sourceColumnIndex: number;
    matchType: 'canonical' | 'synonym';
  }[];
  reviewRequiredFields: string[];
  unresolvedRequiredFields: string[];
  unresolvedOptionalFields: string[];
  reviewOptionalFields: string[];
  optionalCandidateSourceColumnIndices: number[];
  needsReview: boolean;
};

type ParsedWorkbook = {
  firstSheetName: string | null;
  rows: (string | number | boolean | Date | null)[][];
  sourceEncoding: 'utf8' | 'windows-1251' | null;
};

type ServiceInternals = {
  processWorkbookImport(
    data: { importId: string; userId: string; mappingRevision: number },
    attemptId: string,
    file: UploadedRegistryImportFile,
    confirmedAssignments:
      | {
          field: string;
          sourceColumnIndex: number;
          matchType: 'canonical' | 'synonym' | 'manual';
        }[]
      | null,
    preferredCsvEncoding: null,
  ): Promise<void>;
  analyzeColumnMapping(
    headerRow: string[],
    dataRows: string[][],
    sheetName: string,
  ): MappingAnalysis;
  toRegistryRecordCreateManyInputDraft(
    importId: string,
    userId: string,
    row: ParsedRegistryRecord,
  ): Record<string, unknown>;
  buildCompatibilityFeedback(
    columns: { sourceColumnIndex: number; header: string; label: string }[],
    previewRows: string[][],
  ): {
    scope: string;
    sampledRowCount: number;
    entries: {
      expectedType: string;
      sourceColumnIndex: number;
      assessment: string;
    }[];
  };
  parseCsvRows(
    buffer: Buffer,
    preferredEncoding?: string | null,
  ): ParsedWorkbook;
  parseSpreadsheetRows(
    file: UploadedRegistryImportFile,
    additionalDateColumnIndexes?: number[],
    preferredEncoding?: string | null,
    onlyAssignedXlsxDateColumns?: boolean,
  ): ParsedWorkbook;
  getHeaderRowIndex(
    rows: (string | number | boolean | Date | null)[][],
  ): number;
  persistParsedRows(
    importId: string,
    userId: string,
    attemptId: string,
    parsedRows: ParsedRegistryRecord[],
  ): Promise<string[]>;
  toRegistryImportItemDto(
    importRecord: Record<string, unknown>,
    duplicateRowCount?: number | null,
    savedRowCount?: number | null,
  ): Record<string, unknown>;
};

describe('RegistryImportService mapping TTL configuration', () => {
  const repository = {} as never;
  const queue = { add: jest.fn() } as never;

  const withTtlConfig = (value: string | undefined, run: () => void) => {
    const previousValue = process.env.REGISTRY_IMPORT_MAPPING_TTL_HOURS;
    if (value === undefined) {
      delete process.env.REGISTRY_IMPORT_MAPPING_TTL_HOURS;
    } else {
      process.env.REGISTRY_IMPORT_MAPPING_TTL_HOURS = value;
    }

    try {
      run();
    } finally {
      if (previousValue === undefined) {
        delete process.env.REGISTRY_IMPORT_MAPPING_TTL_HOURS;
      } else {
        process.env.REGISTRY_IMPORT_MAPPING_TTL_HOURS = previousValue;
      }
    }
  };

  const getConfiguredTtl = () =>
    (
      new RegistryImportService(repository, queue) as unknown as {
        mappingTtlHours: number;
      }
    ).mappingTtlHours;

  it('defaults to 30 minutes when no value is configured', () => {
    withTtlConfig(undefined, () => {
      expect(getConfiguredTtl()).toBe(0.5);
    });
  });

  it('accepts fractional hours and the 24-hour maximum', () => {
    withTtlConfig('0.25', () => {
      expect(getConfiguredTtl()).toBe(0.25);
    });
    withTtlConfig('24', () => {
      expect(getConfiguredTtl()).toBe(24);
    });
  });

  it('anchors the persisted deadline to the awaiting-mapping start time', async () => {
    let mappingData:
      | { mappingStartedAt: Date; expiresAt: Date; needsReview: boolean }
      | undefined;
    const saveMappingAnalysis = jest.fn(
      (
        _importId: string,
        _attemptId: string,
        data: {
          mappingStartedAt: Date;
          expiresAt: Date;
          needsReview: boolean;
        },
      ) => {
        mappingData = data;
        return Promise.resolve(true);
      },
    );
    const repository = { saveMappingAnalysis };
    const previousValue = process.env.REGISTRY_IMPORT_MAPPING_TTL_HOURS;
    process.env.REGISTRY_IMPORT_MAPPING_TTL_HOURS = '0.5';

    try {
      const service = new RegistryImportService(repository as never, queue);
      const internals = service as unknown as ServiceInternals;
      await internals.processWorkbookImport(
        { importId: 'import-1', userId: 'user-1', mappingRevision: 1 },
        'attempt-1',
        {
          originalname: 'registry.csv',
          size: 16,
          contentHash: 'hash',
          exceedsFileLimit: false,
          buffer: Buffer.from('Unrecognized column\nvalue', 'utf8'),
        },
        null,
        null,
      );
    } finally {
      if (previousValue === undefined) {
        delete process.env.REGISTRY_IMPORT_MAPPING_TTL_HOURS;
      } else {
        process.env.REGISTRY_IMPORT_MAPPING_TTL_HOURS = previousValue;
      }
    }

    if (!mappingData) throw new Error('Mapping analysis was not persisted.');
    expect(mappingData.needsReview).toBe(true);
    expect(mappingData.mappingStartedAt).toBeInstanceOf(Date);
    expect(mappingData.expiresAt.getTime()).toBe(
      mappingData.mappingStartedAt.getTime() + 30 * 60 * 1000,
    );
  });

  it.each(['0', '24.01', 'not-a-number'])(
    'rejects invalid value %s',
    (value) => {
      withTtlConfig(value, () => {
        expect(() => getConfiguredTtl()).toThrow(
          'REGISTRY_IMPORT_MAPPING_TTL_HOURS must be greater than 0 and no more than 24.',
        );
      });
    },
  );
});

describe('RegistryImportService upload admission', () => {
  const user = {
    userId: 'user-1',
    email: 'user@example.test',
    sessionId: 'session-1',
    role: 'USER',
  } as const;

  it('enqueues only after the parent and payload transaction commits', async () => {
    let commitAdmission: (value: unknown) => void = () => {};
    const committed = new Promise((resolve) => {
      commitAdmission = resolve;
    });
    const repository = {
      createImportWithPayloadUnlessDuplicate: jest
        .fn()
        .mockReturnValue(committed),
    };
    const queue = {
      getJob: jest.fn().mockResolvedValue(null),
      add: jest.fn().mockResolvedValue(undefined),
    };
    const service = new RegistryImportService(
      repository as never,
      queue as never,
    );
    const file: UploadedRegistryImportFile = {
      originalname: 'registry.csv',
      buffer: Buffer.from('header\nvalue'),
      size: 12,
      contentHash: 'file-hash',
      exceedsFileLimit: false,
    };
    const upload = service.uploadFiles(user, [file]);

    expect(queue.add).not.toHaveBeenCalled();
    commitAdmission({
      duplicate: false,
      record: {
        id: 'import-1',
        originalFileName: 'registry.csv',
        status: PrismaRegistryImportStatus.queued,
        fileSizeBytes: BigInt(file.size),
        rowCount: 0,
        errorMessage: null,
        createdAt: new Date(),
        startedAt: null,
        finishedAt: null,
        mappingRevision: 0,
      },
    });

    await upload;
    expect(queue.add).toHaveBeenCalledTimes(1);
    expect(file.buffer).toBeUndefined();
  });

  it('does not enqueue a file whose admission transaction rolls back', async () => {
    const repository = {
      createImportWithPayloadUnlessDuplicate: jest
        .fn()
        .mockRejectedValue(new Error('payload write failed')),
    };
    const queue = { getJob: jest.fn(), add: jest.fn() };
    const service = new RegistryImportService(
      repository as never,
      queue as never,
    );
    const file: UploadedRegistryImportFile = {
      originalname: 'registry.csv',
      buffer: Buffer.from('header\nvalue'),
      size: 12,
      contentHash: 'file-hash',
      exceedsFileLimit: false,
    };

    await expect(service.uploadFiles(user, [file])).rejects.toThrow(
      'payload write failed',
    );
    expect(queue.add).not.toHaveBeenCalled();
    expect(file.buffer).toBeUndefined();
  });
});

describe('RegistryImportService duplicate reporting', () => {
  const queue = { add: jest.fn() } as never;

  it('reports duplicate source rows within the current user’s import space', async () => {
    const createdAt = new Date('2026-12-20T12:00:00.000Z');
    const makeImport = (
      id: string,
      rowCount: number,
      status: PrismaRegistryImportStatus,
    ) =>
      ({
        id,
        originalFileName: `${id}.csv`,
        status,
        fileSizeBytes: BigInt(100),
        rowCount,
        errorMessage: null,
        createdAt,
        startedAt: null,
        finishedAt: null,
        mappingRevision: 0,
        failureCode: null,
        mappingExpiresAt: null,
      }) as never;
    const completedImports = [
      makeImport('all-duplicates', 5, PrismaRegistryImportStatus.completed),
      makeImport('mixed', 5, PrismaRegistryImportStatus.completed),
      makeImport('unique', 5, PrismaRegistryImportStatus.completed),
      makeImport('queued', 0, PrismaRegistryImportStatus.queued),
    ];
    const repository = {
      expireMappings: jest.fn().mockResolvedValue(undefined),
      listImports: jest.fn().mockResolvedValue(completedImports),
      countImports: jest.fn().mockResolvedValue(completedImports.length),
      countCanonicalRecordsByImportIds: jest.fn().mockResolvedValue(
        new Map([
          ['all-duplicates', 0],
          ['mixed', 2],
          ['unique', 5],
        ]),
      ),
    };
    const service = new RegistryImportService(repository as never, queue);
    const user = {
      userId: 'user-1',
      email: 'user@example.test',
      sessionId: 'session-1',
      role: 'USER',
    } as const;

    const result = await service.listImports(user, {});

    expect(repository.listImports).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1' }),
    );
    expect(repository.countCanonicalRecordsByImportIds).toHaveBeenCalledWith([
      'all-duplicates',
      'mixed',
      'unique',
    ]);
    expect(result.items.map((item) => item.duplicateRowCount)).toEqual([
      5,
      3,
      0,
      null,
    ]);
    expect(result.items.map((item) => item.savedRowCount)).toEqual([
      0,
      2,
      5,
      null,
    ]);
  });
});

describe('RegistryImportService fingerprint policy recovery', () => {
  it('prepares legacy queued attempts for v2 before replaying persisted mappings', async () => {
    const legacyAssignments = [
      {
        field: 'registrationNumber',
        sourceColumnIndex: 0,
        matchType: 'canonical',
      },
      { field: 'sellerTaxNumber', sourceColumnIndex: 1, matchType: 'manual' },
    ];
    const repository = {
      claimProcessing: jest.fn().mockResolvedValue(true),
      findOwnedImportById: jest.fn().mockResolvedValue({
        originalFileName: 'registry.csv',
        fileSizeBytes: BigInt(12),
        sourceEncoding: null,
        dictionaryVersion: '1',
        assignments: legacyAssignments,
      }),
      getPayload: jest.fn().mockResolvedValue({
        content: Uint8Array.from(Buffer.from('source payload')),
      }),
      prepareProcessingAttemptForDictionaryVersion: jest
        .fn()
        .mockResolvedValue(true),
    };
    const service = new RegistryImportService(
      repository as never,
      {
        getJob: jest.fn().mockResolvedValue(null),
        add: jest.fn(),
      } as never,
    );
    const internals = service as unknown as {
      processWorkbookImport: (...args: unknown[]) => Promise<void>;
    };
    const processWorkbookImport = jest
      .spyOn(internals, 'processWorkbookImport')
      .mockResolvedValue(undefined);
    const data = { importId: 'import-1', userId: 'user-1', mappingRevision: 1 };

    await service.processQueuedImport(data, 'attempt-2');

    expect(
      repository.prepareProcessingAttemptForDictionaryVersion,
    ).toHaveBeenCalledWith('import-1', 'user-1', 'attempt-2', '2', [
      { field: 'sellerTaxNumber', sourceColumnIndex: 1, matchType: 'manual' },
    ]);
    expect(processWorkbookImport).toHaveBeenCalledWith(
      data,
      'attempt-2',
      expect.objectContaining({ originalname: 'registry.csv' }),
      [{ field: 'sellerTaxNumber', sourceColumnIndex: 1, matchType: 'manual' }],
      null,
    );
  });
});

describe('RegistryImportService column mapping', () => {
  const repository = {} as never;
  const queue = { add: jest.fn() } as never;
  const service = new RegistryImportService(repository, queue);
  const internals = service as unknown as ServiceInternals;

  const requiredHeaders = () =>
    REGISTRY_IMPORT_COLUMN_SPECS.filter((spec) => spec.required).map(
      (spec) => spec.header,
    );

  it('uses exactly the 13 approved required fields and excludes ignored fields', () => {
    expect(REGISTRY_IMPORT_COLUMN_SPECS).toHaveLength(13);
    expect(REGISTRY_IMPORT_COLUMN_SPECS.every((spec) => spec.required)).toBe(
      true,
    );
    expect(REGISTRY_IMPORT_COLUMN_SPECS.map((spec) => spec.field)).toEqual([
      'sellerTaxNumber',
      'sellerName',
      'buyerRegionCode',
      'buyerTaxNumber',
      'buyerName',
      'invoiceDate',
      'itemDescription',
      'uktzedCode',
      'unitName',
      'quantity',
      'unitPriceActual',
      'supplyAmountWithoutVat',
      'vatAmount',
    ]);
    expect(REGISTRY_IMPORT_ALL_COLUMN_SPECS).toHaveLength(34);
  });

  it('rejects incomplete persisted assignments before converting or saving rows', async () => {
    const repository = {
      failAttempt: jest.fn().mockResolvedValue(true),
      saveMappingAnalysis: jest.fn(),
    };
    const service = new RegistryImportService(repository as never, queue);
    const internals = service as unknown as ServiceInternals;

    await internals.processWorkbookImport(
      { importId: 'import-1', userId: 'user-1', mappingRevision: 1 },
      'attempt-1',
      {
        originalname: 'registry.csv',
        size: 18,
        contentHash: 'hash',
        exceedsFileLimit: false,
        buffer: Buffer.from('source header\nvalue', 'utf8'),
      },
      [{ field: 'sellerTaxNumber', sourceColumnIndex: 0, matchType: 'manual' }],
      null,
    );

    expect(repository.failAttempt).toHaveBeenCalledWith(
      'import-1',
      'attempt-1',
      expect.stringContaining('sellerName'),
      'MAPPING_INCOMPLETE',
    );
    expect(repository.saveMappingAnalysis).not.toHaveBeenCalled();
  });

  it('maps canonical headers and synonyms, but sends a required synonym-only match to review', () => {
    const headers = requiredHeaders().map((header) =>
      header === 'Обсяги постачання без ПДВ' ? 'Сума без ПДВ' : header,
    );

    const result = internals.analyzeColumnMapping(headers, [], 'Sheet1');

    expect(
      result.assignments.find(
        (assignment) => assignment.field === 'supplyAmountWithoutVat',
      ),
    ).toMatchObject({
      sourceColumnIndex: headers.indexOf('Сума без ПДВ'),
      matchType: 'synonym',
    });
    expect(result.reviewRequiredFields).toContain('supplyAmountWithoutVat');
    expect(result.unresolvedRequiredFields).not.toContain(
      'supplyAmountWithoutVat',
    );
    expect(result.needsReview).toBe(true);
  });

  it('reserves all canonical matches before considering a synonym collision', () => {
    const target = REGISTRY_IMPORT_COLUMN_SPECS.find(
      (spec) => spec.field === 'supplyAmountWithoutVat',
    );
    if (!target) throw new Error('Missing supplyAmountWithoutVat policy.');
    const originalSynonyms = [...target.synonyms];
    target.synonyms.splice(
      0,
      target.synonyms.length,
      'Найменування/ПІБ (Покупець)',
    );

    try {
      const headers = requiredHeaders().filter(
        (header) => header !== 'Обсяги постачання без ПДВ',
      );
      const buyerNameIndex = headers.indexOf('Найменування/ПІБ (Покупець)');
      const result = internals.analyzeColumnMapping(headers, [], 'Sheet1');

      expect(
        result.assignments.find((item) => item.field === 'buyerName'),
      ).toMatchObject({ sourceColumnIndex: buyerNameIndex });
      expect(
        result.assignments.some(
          (item) => item.field === 'supplyAmountWithoutVat',
        ),
      ).toBe(false);
      expect(result.unresolvedRequiredFields).toContain(
        'supplyAmountWithoutVat',
      );
    } finally {
      target.synonyms.splice(0, target.synonyms.length, ...originalSynonyms);
    }
  });

  it('requests review for unknown source columns even when all required targets are assigned', () => {
    const required = requiredHeaders();
    const unknownColumn = internals.analyzeColumnMapping(
      [...required, 'Невідома колонка'],
      [['value']],
      'Sheet1',
    );
    expect(unknownColumn.needsReview).toBe(true);
    expect(unknownColumn.unresolvedRequiredFields).toEqual([]);
    expect(unknownColumn.reviewOptionalFields).toEqual([]);
    expect(unknownColumn.optionalCandidateSourceColumnIndices).toEqual([
      required.length,
    ]);
  });

  it('does not require or map ignored document number columns', () => {
    const headers = [...requiredHeaders(), 'Реєстраційний №', 'Номер ПН/РК'];
    const result = internals.analyzeColumnMapping(headers, [], 'Sheet1');

    expect(result.needsReview).toBe(false);
    expect(result.unresolvedRequiredFields).toEqual([]);
    expect(result.assignments.map((item) => item.field)).not.toContain(
      'registrationNumber',
    );
    expect(result.assignments.map((item) => item.field)).not.toContain(
      'invoiceNumber',
    );
  });

  it.each(['registrationNumber', 'invoiceNumber', 'isExcluded'])(
    'rejects ignored mapping target %s',
    async (field) => {
      const repository = {
        getOwnedImportForMapping: jest.fn().mockResolvedValue({
          status: PrismaRegistryImportStatus.awaiting_mapping,
          failureCode: null,
          mappingExpiresAt: new Date(Date.now() + 60_000),
          mappingRevision: 1,
          dictionaryVersion: '2',
          sourceHeaders: [
            { sourceColumnIndex: 0, header: 'Source', label: 'Source' },
          ],
        }),
        updateConfirmedMapping: jest.fn(),
      };
      const service = new RegistryImportService(repository as never, queue);
      const user = {
        userId: 'user-1',
        email: 'user@example.test',
        sessionId: 'session-1',
        role: 'USER',
      } as const;

      await expect(
        service.confirmMapping(user, 'import-1', {
          revision: 1,
          assignments: [{ field, sourceColumnIndex: 0 }],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(repository.updateConfirmedMapping).not.toHaveBeenCalled();
    },
  );

  it('does not expose legacy document assignments from a pending mapping', async () => {
    const expiresAt = new Date(Date.now() + 60_000);
    const repository = {
      getOwnedImportForMapping: jest
        .fn()
        .mockResolvedValueOnce({
          status: PrismaRegistryImportStatus.awaiting_mapping,
          failureCode: null,
          mappingExpiresAt: expiresAt,
          mappingRevision: 1,
          dictionaryVersion: '1',
          sheetName: 'Sheet1',
          sourceHeaders: [
            {
              sourceColumnIndex: 0,
              header: 'Registration',
              label: 'Registration',
            },
            {
              sourceColumnIndex: 1,
              header: 'Seller tax id',
              label: 'Seller tax id',
            },
          ],
          previewRows: [['old-reg', '123']],
          assignments: [
            {
              field: 'registrationNumber',
              sourceColumnIndex: 0,
              matchType: 'canonical',
            },
            {
              field: 'sellerTaxNumber',
              sourceColumnIndex: 1,
              matchType: 'canonical',
            },
          ],
          reviewRequiredFields: ['registrationNumber', 'sellerName'],
          unresolvedRequiredFields: ['registrationNumber', 'sellerName'],
          reviewOptionalFields: ['invoiceNumber'],
          unresolvedOptionalFields: ['invoiceNumber'],
          optionalCandidateSourceColumnIndices: [0],
        })
        .mockResolvedValueOnce({
          status: PrismaRegistryImportStatus.awaiting_mapping,
          failureCode: null,
          mappingExpiresAt: expiresAt,
          mappingRevision: 2,
          dictionaryVersion: '2',
          sheetName: 'Sheet1',
          sourceHeaders: [
            {
              sourceColumnIndex: 0,
              header: 'Registration',
              label: 'Registration',
            },
            {
              sourceColumnIndex: 1,
              header: 'Seller tax id',
              label: 'Seller tax id',
            },
          ],
          previewRows: [['old-reg', '123']],
          assignments: [
            {
              field: 'sellerTaxNumber',
              sourceColumnIndex: 1,
              matchType: 'canonical',
            },
          ],
          reviewRequiredFields: ['sellerName'],
          unresolvedRequiredFields: REGISTRY_IMPORT_COLUMN_SPECS.filter(
            (spec) => spec.required && spec.field !== 'sellerTaxNumber',
          ).map((spec) => spec.field),
          reviewOptionalFields: [],
          unresolvedOptionalFields: [],
          optionalCandidateSourceColumnIndices: [0],
        }),
      refreshAwaitingMappingPolicy: jest.fn().mockResolvedValue('refreshed'),
    };
    const service = new RegistryImportService(repository as never, queue);
    const user = {
      userId: 'user-1',
      email: 'user@example.test',
      sessionId: 'session-1',
      role: 'USER',
    } as const;

    const result = await service.getMapping(user, 'import-1');

    expect(result.fields).toHaveLength(13);
    expect(result.revision).toBe(2);
    expect(result.dictionaryVersion).toBe('2');
    expect(result.assignments).toEqual([
      expect.objectContaining({ field: 'sellerTaxNumber' }),
    ]);
    expect(result.reviewRequiredFields).toEqual(['sellerName']);
    expect(result.unresolvedRequiredFields).toHaveLength(12);
    expect(result.reviewOptionalFields).toEqual([]);
    expect(result.unresolvedOptionalFields).toEqual([]);
    expect(result.mappingExpiresAt).toBe(expiresAt);
    expect(repository.refreshAwaitingMappingPolicy).toHaveBeenCalledWith(
      'import-1',
      'user-1',
      1,
      expect.objectContaining({ dictionaryVersion: '2' }),
    );
  });

  it('rejects a stale confirmation after refreshing a legacy mapping revision', async () => {
    const expiresAt = new Date(Date.now() + 60_000);
    const repository = {
      getOwnedImportForMapping: jest
        .fn()
        .mockResolvedValueOnce({
          status: PrismaRegistryImportStatus.awaiting_mapping,
          failureCode: null,
          mappingExpiresAt: expiresAt,
          mappingRevision: 4,
          dictionaryVersion: '1',
          sourceHeaders: [],
          previewRows: [],
          assignments: [],
        })
        .mockResolvedValueOnce({
          status: PrismaRegistryImportStatus.awaiting_mapping,
          failureCode: null,
          mappingExpiresAt: expiresAt,
          mappingRevision: 5,
          dictionaryVersion: '2',
          sourceHeaders: [],
          previewRows: [],
          assignments: [],
        }),
      refreshAwaitingMappingPolicy: jest.fn().mockResolvedValue('refreshed'),
      updateConfirmedMapping: jest.fn(),
    };
    const service = new RegistryImportService(repository as never, queue);
    const user = {
      userId: 'user-1',
      email: 'user@example.test',
      sessionId: 'session-1',
      role: 'USER',
    } as const;

    await expect(
      service.confirmMapping(user, 'import-1', {
        revision: 4,
        assignments: [],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(repository.updateConfirmedMapping).not.toHaveBeenCalled();
  });

  it.each(['expired', 'cleanup-race'])(
    'returns 410 when expiry wins while refreshing a legacy mapping (%s)',
    async (expiryRace) => {
      const expiresAt = new Date(Date.now() + 60_000);
      const legacyRecord = {
        status: PrismaRegistryImportStatus.awaiting_mapping,
        failureCode: null,
        mappingExpiresAt: expiresAt,
        mappingRevision: 1,
        dictionaryVersion: '1',
        sourceHeaders: [],
        previewRows: [],
        assignments: [],
      };
      const repository = {
        getOwnedImportForMapping: jest
          .fn()
          .mockResolvedValueOnce(legacyRecord)
          .mockResolvedValueOnce({
            ...legacyRecord,
            status: PrismaRegistryImportStatus.failed,
            failureCode: 'MAPPING_EXPIRED',
          }),
        refreshAwaitingMappingPolicy: jest
          .fn()
          .mockResolvedValue(
            expiryRace === 'expired' ? 'expired' : 'refreshed',
          ),
      };
      if (expiryRace === 'expired') {
        repository.getOwnedImportForMapping.mockResolvedValueOnce(legacyRecord);
      }
      const service = new RegistryImportService(repository as never, queue);
      const user = {
        userId: 'user-1',
        email: 'user@example.test',
        sessionId: 'session-1',
        role: 'USER',
      } as const;

      await expect(service.getMapping(user, 'import-1')).rejects.toBeInstanceOf(
        GoneException,
      );
    },
  );

  it('does not expose legacy ignored targets in import list items', () => {
    const row = internals.toRegistryImportItemDto({
      id: 'import-1',
      originalFileName: 'registry.csv',
      status: PrismaRegistryImportStatus.awaiting_mapping,
      fileSizeBytes: BigInt(100),
      rowCount: 0,
      errorMessage: null,
      createdAt: new Date(),
      startedAt: null,
      finishedAt: null,
      mappingRevision: 1,
      failureCode: null,
      mappingExpiresAt: new Date(Date.now() + 60_000),
      reviewRequiredFields: ['registrationNumber', 'sellerName'],
      unresolvedRequiredFields: ['invoiceNumber', 'sellerName'],
      reviewOptionalFields: ['invoiceNumber'],
      unresolvedOptionalFields: ['registrationNumber'],
      optionalCandidateSourceColumnIndices: [],
    });

    expect(row.reviewRequiredFields).toEqual(['sellerName']);
    expect(row.unresolvedRequiredFields).toEqual(['sellerName']);
    expect(row.reviewOptionalFields).toEqual([]);
    expect(row.unresolvedOptionalFields).toEqual([]);
  });

  it('does not create a review trigger for known Ignored columns', () => {
    const result = internals.analyzeColumnMapping(
      [...requiredHeaders(), 'Виключено'],
      [['true']],
      'Sheet1',
    );

    expect(result.needsReview).toBe(false);
    expect(result.assignments.some((item) => item.field === 'isExcluded')).toBe(
      false,
    );
  });

  it('does not read or include Ignored values in the RegistryRecord create input', () => {
    const row = {
      rowNumber: 2,
      sellerTaxNumber: '123',
      sellerName: 'Seller',
      buyerRegionCode: 'UA',
      buyerTaxNumber: '456',
      buyerName: 'Buyer',
      invoiceDate: '2026-01-05',
      itemDescription: 'Item',
      uktzedCode: '1001',
      unitName: 'kg',
      quantity: '2',
      unitPriceActual: '5',
      supplyAmountWithoutVat: '10',
      vatAmount: '2',
    } as ParsedRegistryRecord;

    const targetFields = new Set(
      REGISTRY_IMPORT_COLUMN_SPECS.map((spec) => spec.field),
    );
    const ignoredFields = REGISTRY_IMPORT_ALL_COLUMN_SPECS.filter(
      (spec) => !targetFields.has(spec.field),
    ).map((spec) => spec.field);
    for (const field of ignoredFields) {
      Object.defineProperty(row, field, {
        get: () => {
          throw new Error(`Ignored field ${field} was read.`);
        },
      });
    }

    const input = internals.toRegistryRecordCreateManyInputDraft(
      'import-1',
      'user-1',
      row,
    );

    for (const field of ignoredFields) {
      expect(Object.hasOwn(input, field)).toBe(false);
    }
    expect(input.isCanonical).toBe(false);
  });

  it('hashes the 13 normalized fields and ignores document numbers', () => {
    const row = {
      rowNumber: 2,
      sellerTaxNumber: '123',
      sellerName: 'Seller  Name',
      buyerRegionCode: 'UA-32',
      buyerTaxNumber: '456',
      buyerName: 'Buyer',
      invoiceDate: '2026-01-05',
      itemDescription: 'Item',
      uktzedCode: '1001.0',
      unitName: 'kg',
      quantity: '2',
      unitPriceActual: '5',
      supplyAmountWithoutVat: '10',
      vatAmount: '2',
      registrationNumber: 'reg-1',
      invoiceNumber: 'invoice-1',
    } as ParsedRegistryRecord;
    const base = internals.toRegistryRecordCreateManyInputDraft(
      'import-1',
      'user-1',
      row,
    );

    const fieldChanges: Partial<ParsedRegistryRecord>[] = [
      { sellerTaxNumber: '124' },
      { sellerName: 'Seller Other' },
      { buyerRegionCode: 'UA-33' },
      { buyerTaxNumber: '457' },
      { buyerName: 'Buyer Other' },
      { invoiceDate: '2026-01-06' },
      { itemDescription: 'Other item' },
      { uktzedCode: '1002' },
      { unitName: 'pcs' },
      { quantity: '3' },
      { unitPriceActual: '6' },
      { supplyAmountWithoutVat: '11' },
      { vatAmount: '3' },
    ];

    for (const changes of fieldChanges) {
      const changed = internals.toRegistryRecordCreateManyInputDraft(
        'import-1',
        'user-1',
        { ...row, ...changes },
      );
      expect(changed.operationFingerprint).not.toBe(base.operationFingerprint);
    }

    const differentDocumentNumbers =
      internals.toRegistryRecordCreateManyInputDraft('import-2', 'user-1', {
        ...row,
        registrationNumber: 'reg-2',
        invoiceNumber: 'invoice-2',
      });
    expect(differentDocumentNumbers.operationFingerprint).toBe(
      base.operationFingerprint,
    );
    expect(differentDocumentNumbers.duplicateGroupKey).toBe(
      base.duplicateGroupKey,
    );
    expect(Object.hasOwn(differentDocumentNumbers, 'registrationNumber')).toBe(
      false,
    );
    expect(Object.hasOwn(differentDocumentNumbers, 'invoiceNumber')).toBe(
      false,
    );
  });

  it('normalizes decimal scale but preserves source precision and structural text values', () => {
    const row = {
      rowNumber: 2,
      sellerTaxNumber: '123',
      sellerName: 'Seller',
      buyerRegionCode: 'UA-32',
      buyerTaxNumber: '456',
      buyerName: 'Buyer',
      invoiceDate: '2026-01-05',
      itemDescription: 'Item|one',
      uktzedCode: '1001',
      unitName: 'kg',
      quantity: '1,00',
      unitPriceActual: '190511.508',
      supplyAmountWithoutVat: '10',
      vatAmount: '2',
    } as ParsedRegistryRecord;
    const fingerprint = (candidate: ParsedRegistryRecord) =>
      internals.toRegistryRecordCreateManyInputDraft(
        'import-1',
        'user-1',
        candidate,
      ).operationFingerprint;

    expect(fingerprint({ ...row, quantity: '1.0' })).toBe(fingerprint(row));
    expect(fingerprint({ ...row, unitPriceActual: '190511.51' })).not.toBe(
      fingerprint(row),
    );
    expect(
      fingerprint({ ...row, itemDescription: 'Item', uktzedCode: 'one|1001' }),
    ).not.toBe(fingerprint(row));
    expect(
      fingerprint({ ...row, itemDescription: 'Item|one\n"two"' }),
    ).not.toBe(fingerprint(row));
  });

  it('persists repeated operation fingerprints from one source file', async () => {
    const writtenRowNumbers: number[] = [];
    const createRecordsForAttempt = jest.fn(
      (
        _importId: string,
        _attemptId: string,
        records: { rowNumber: number; operationFingerprint: string }[],
      ) => {
        writtenRowNumbers.push(...records.map((record) => record.rowNumber));
        return Promise.resolve(true);
      },
    );
    const service = new RegistryImportService(
      { createRecordsForAttempt } as never,
      queue,
    );
    const internals = service as unknown as ServiceInternals;
    const original = {
      rowNumber: 2,
      sellerTaxNumber: '123',
      buyerTaxNumber: '456',
      invoiceDate: '2026-01-05',
      itemDescription: 'Item',
      unitName: 'kg',
      quantity: '2',
      supplyAmountWithoutVat: '10',
      vatAmount: '2',
      uktzedCode: '1001',
    } as ParsedRegistryRecord;
    const repeated = { ...original, rowNumber: 3 };
    const distinct = { ...original, rowNumber: 4, quantity: '3' };

    const fingerprints = await internals.persistParsedRows(
      'import-1',
      'user-1',
      'attempt-1',
      [original, repeated, distinct],
    );

    expect(fingerprints).toHaveLength(2);
    expect(createRecordsForAttempt).toHaveBeenCalledTimes(1);
    expect(writtenRowNumbers).toEqual([2, 3, 4]);
  });

  it('reports preview type mismatches as warnings without changing conversion', () => {
    const feedback = internals.buildCompatibilityFeedback(
      [{ sourceColumnIndex: 0, header: 'Quantity', label: 'Quantity' }],
      [['not a number']],
    );

    expect(feedback.scope).toBe('preview');
    expect(feedback.sampledRowCount).toBe(1);
    expect(feedback.entries).toContainEqual(
      expect.objectContaining({
        expectedType: 'decimal',
        sourceColumnIndex: 0,
        assessment: 'warning',
      }),
    );
  });

  it('keeps an explicit CSV encoding when a custom-header file is reviewed and replayed', () => {
    const buffer = Buffer.concat([
      Buffer.from('source name,source unit\n', 'ascii'),
      Buffer.from([
        0xcf, 0xf8, 0xe5, 0xed, 0xe8, 0xf6, 0xff, 0x2c, 0xea, 0xe3, 0x0a,
      ]),
    ]);

    const firstParse = internals.parseCsvRows(buffer);
    const replay = internals.parseCsvRows(buffer, firstParse.sourceEncoding);

    expect(firstParse.sourceEncoding).toBe('windows-1251');
    expect(firstParse.rows[1]).toEqual(['Пшениця', 'кг']);
    expect(replay.rows[1]).toEqual(firstParse.rows[1]);
  });

  it('date-normalizes only the manually assigned XLSX invoiceDate source column', () => {
    const worksheet = utils.aoa_to_sheet([
      ['Дата виписки', 'Imported date'],
      [45292, 45293],
    ]);
    const workbook = utils.book_new();
    utils.book_append_sheet(workbook, worksheet, 'Sheet1');
    const buffer = write(workbook, {
      type: 'buffer',
      bookType: 'xlsx',
    }) as Buffer;
    const parsed = internals.parseSpreadsheetRows(
      {
        originalname: 'custom.xlsx',
        size: buffer.length,
        contentHash: 'hash',
        exceedsFileLimit: false,
        buffer,
      },
      [1],
      null,
      true,
    );

    expect(parsed.rows[1][0]).toBe(45292);
    expect(parsed.rows[1][1]).toBe('2024-01-02');
  });

  it('keeps XLSX physical row indexes while normalizing dates after blank rows', () => {
    const worksheet = utils.aoa_to_sheet([
      ['Imported date'],
      [45292],
      [],
      [45293],
    ]);
    const workbook = utils.book_new();
    utils.book_append_sheet(workbook, worksheet, 'Sheet1');
    const buffer = write(workbook, {
      type: 'buffer',
      bookType: 'xlsx',
    }) as Buffer;
    const parsed = internals.parseSpreadsheetRows(
      {
        originalname: 'custom.xlsx',
        size: buffer.length,
        contentHash: 'hash',
        exceedsFileLimit: false,
        buffer,
      },
      [0],
      null,
      true,
    );

    expect(parsed.rows[1][0]).toBe('2024-01-01');
    expect(parsed.rows[2][0]).toBe('2024-01-02');
  });

  it('accounts for XLSX used-range row and column offsets when normalizing dates', () => {
    const worksheet = utils.aoa_to_sheet([
      ['Imported date'],
      [45292],
      [],
      [45293],
    ]);
    const cells = worksheet as unknown as Record<string, unknown>;
    cells['B2'] = cells['A1'];
    cells['B3'] = cells['A2'];
    cells['B5'] = cells['A4'];
    delete cells['A1'];
    delete cells['A2'];
    delete cells['A4'];
    worksheet['!ref'] = 'B2:B5';
    const workbook = utils.book_new();
    utils.book_append_sheet(workbook, worksheet, 'Sheet1');
    const buffer = write(workbook, {
      type: 'buffer',
      bookType: 'xlsx',
    }) as Buffer;
    const parsed = internals.parseSpreadsheetRows(
      {
        originalname: 'offset.xlsx',
        size: buffer.length,
        contentHash: 'hash',
        exceedsFileLimit: false,
        buffer,
      },
      [0],
      null,
      true,
    );

    expect(parsed.rows[1][0]).toBe('2024-01-01');
    expect(parsed.rows[2][0]).toBe('2024-01-02');
  });

  it('keeps date rows aligned when a formula returns an empty string', () => {
    const worksheet = utils.aoa_to_sheet([
      ['Imported date'],
      [null],
      [45292],
      [45293],
    ]);
    worksheet.A2 = { t: 's', v: '', f: '""' };
    worksheet['!ref'] = 'A1:A4';
    const workbook = utils.book_new();
    utils.book_append_sheet(workbook, worksheet, 'Sheet1');
    const buffer = write(workbook, {
      type: 'buffer',
      bookType: 'xlsx',
    }) as Buffer;
    const parsed = internals.parseSpreadsheetRows(
      {
        originalname: 'formula-empty.xlsx',
        size: buffer.length,
        contentHash: 'hash',
        exceedsFileLimit: false,
        buffer,
      },
      [0],
      null,
      true,
    );

    expect(parsed.rows).toEqual([
      ['Imported date'],
      [''],
      ['2024-01-01'],
      ['2024-01-02'],
    ]);
  });

  it('skips XLSX error-only rows consistently before date normalization', () => {
    const worksheet = utils.aoa_to_sheet([
      ['Imported date'],
      [null],
      [45292],
      [45293],
    ]);
    worksheet.A2 = { t: 'e', v: 7, w: '#DIV/0!' };
    worksheet['!ref'] = 'A1:A4';
    const workbook = utils.book_new();
    utils.book_append_sheet(workbook, worksheet, 'Sheet1');
    const buffer = write(workbook, {
      type: 'buffer',
      bookType: 'xlsx',
    }) as Buffer;
    const parsed = internals.parseSpreadsheetRows(
      {
        originalname: 'error-row.xlsx',
        size: buffer.length,
        contentHash: 'hash',
        exceedsFileLimit: false,
        buffer,
      },
      [0],
      null,
      true,
    );

    expect(parsed.rows).toEqual([
      ['Imported date'],
      ['2024-01-01'],
      ['2024-01-02'],
    ]);
  });

  it('keeps an XLSX date formula error null when another cell keeps the row', () => {
    const worksheet = utils.aoa_to_sheet([
      ['Imported date', 'Item'],
      [null, 'Valid data'],
      [45292, 'Another item'],
    ]);
    worksheet.A2 = { t: 'e', v: 7, w: '#DIV/0!' };
    worksheet['!ref'] = 'A1:B3';
    const workbook = utils.book_new();
    utils.book_append_sheet(workbook, worksheet, 'Sheet1');
    const buffer = write(workbook, {
      type: 'buffer',
      bookType: 'xlsx',
    }) as Buffer;
    const parsed = internals.parseSpreadsheetRows(
      {
        originalname: 'mixed-error-row.xlsx',
        size: buffer.length,
        contentHash: 'hash',
        exceedsFileLimit: false,
        buffer,
      },
      [0],
      null,
      true,
    );

    expect(parsed.rows).toEqual([
      ['Imported date', 'Item'],
      [null, 'Valid data'],
      ['2024-01-01', 'Another item'],
    ]);
  });

  it('uses the first non-empty XLSX row as header when the used range starts blank', () => {
    const worksheet = utils.aoa_to_sheet([
      [null, null],
      ['Дата виписки', 'Item'],
      [45292, 'Пшениця'],
    ]);
    worksheet['!ref'] = 'A1:B3';
    const workbook = utils.book_new();
    utils.book_append_sheet(workbook, worksheet, 'Sheet1');
    const buffer = write(workbook, {
      type: 'buffer',
      bookType: 'xlsx',
    }) as Buffer;
    const parsed = internals.parseSpreadsheetRows({
      originalname: 'leading-blank.xlsx',
      size: buffer.length,
      contentHash: 'hash',
      exceedsFileLimit: false,
      buffer,
    });

    expect(internals.getHeaderRowIndex(parsed.rows)).toBe(0);
    expect(parsed.rows[1]).toEqual(['2024-01-01', 'Пшениця']);
  });

  it('returns 410 when mapping has already expired before the request', async () => {
    const repository = {
      getOwnedImportForMapping: jest.fn().mockResolvedValue({
        status: PrismaRegistryImportStatus.failed,
        failureCode: 'MAPPING_EXPIRED',
      }),
    };
    const service = new RegistryImportService(repository as never, queue);
    const user = {
      userId: 'user-1',
      email: 'user@example.test',
      sessionId: 'session-1',
      role: 'USER',
    } as const;

    await expect(service.getMapping(user, 'import-1')).rejects.toBeInstanceOf(
      GoneException,
    );
    await expect(
      service.confirmMapping(
        user,
        'import-1',
        {} as ConfirmRegistryImportMappingDto,
      ),
    ).rejects.toBeInstanceOf(GoneException);
  });

  it('returns 410 when periodic expiry cleanup wins the GET mapping race', async () => {
    const repository = {
      getOwnedImportForMapping: jest
        .fn()
        .mockResolvedValueOnce({
          status: PrismaRegistryImportStatus.awaiting_mapping,
          failureCode: null,
          mappingExpiresAt: new Date(Date.now() - 1),
        })
        .mockResolvedValueOnce({
          status: PrismaRegistryImportStatus.failed,
          failureCode: 'MAPPING_EXPIRED',
        }),
      expireMapping: jest.fn().mockResolvedValue(false),
    };
    const service = new RegistryImportService(repository as never, queue);
    const user = {
      userId: 'user-1',
      email: 'user@example.test',
      sessionId: 'session-1',
      role: 'USER',
    } as const;

    await expect(service.getMapping(user, 'import-1')).rejects.toBeInstanceOf(
      GoneException,
    );
  });

  it('keeps a confirmed import queued when Redis enqueue fails', async () => {
    const requiredFields = REGISTRY_IMPORT_COLUMN_SPECS.filter(
      (spec) => spec.required,
    );
    const waitingImport = {
      id: 'import-1',
      originalFileName: 'registry.csv',
      status: PrismaRegistryImportStatus.awaiting_mapping,
      fileSizeBytes: BigInt(100),
      rowCount: 0,
      errorMessage: null,
      createdAt: new Date(),
      startedAt: null,
      finishedAt: null,
      mappingRevision: 4,
      dictionaryVersion: '2',
      sourceHeaders: requiredFields.map((spec, sourceColumnIndex) => ({
        sourceColumnIndex,
        header: spec.header,
        label: spec.header,
      })),
    };
    const queuedImport = {
      ...waitingImport,
      status: PrismaRegistryImportStatus.queued,
      mappingRevision: 5,
    };
    const repository = {
      getOwnedImportForMapping: jest.fn().mockResolvedValue(waitingImport),
      updateConfirmedMapping: jest.fn().mockResolvedValue('updated'),
      findOwnedImportById: jest.fn().mockResolvedValue(queuedImport),
    };
    const queue = {
      getJob: jest.fn().mockResolvedValue(null),
      add: jest.fn().mockRejectedValue(new Error('Redis down')),
    };
    const service = new RegistryImportService(
      repository as never,
      queue as never,
    );
    const user = {
      userId: 'user-1',
      email: 'user@example.test',
      sessionId: 'session-1',
      role: 'USER',
    } as const;
    const assignments = requiredFields.map((spec, sourceColumnIndex) => ({
      field: spec.field,
      sourceColumnIndex,
    }));

    const result = await service.confirmMapping(user, 'import-1', {
      revision: 4,
      assignments,
    });

    expect(result.status).toBe('queued');
    expect(queue.add).toHaveBeenCalledTimes(1);
    expect(repository.findOwnedImportById).toHaveBeenCalledWith(
      'import-1',
      'user-1',
    );
  });

  it('returns saved and duplicate counts when the worker completes before mapping confirmation responds', async () => {
    const requiredFields = REGISTRY_IMPORT_COLUMN_SPECS.filter(
      (spec) => spec.required,
    );
    const completedImport = {
      id: 'import-1',
      originalFileName: 'registry.csv',
      status: PrismaRegistryImportStatus.completed,
      fileSizeBytes: BigInt(100),
      rowCount: 10,
      errorMessage: null,
      createdAt: new Date(),
      startedAt: new Date(),
      finishedAt: new Date(),
      mappingRevision: 5,
      mappingExpiresAt: null,
      failureCode: null,
      reviewRequiredFields: [],
      unresolvedRequiredFields: [],
      reviewOptionalFields: [],
      unresolvedOptionalFields: [],
      optionalCandidateSourceColumnIndices: [],
    };
    const repository = {
      getOwnedImportForMapping: jest.fn().mockResolvedValue({
        ...completedImport,
        status: PrismaRegistryImportStatus.awaiting_mapping,
        mappingRevision: 4,
        dictionaryVersion: '2',
        sourceHeaders: requiredFields.map((spec, sourceColumnIndex) => ({
          sourceColumnIndex,
          header: spec.header,
          label: spec.header,
        })),
      }),
      updateConfirmedMapping: jest.fn().mockResolvedValue('updated'),
      findOwnedImportById: jest.fn().mockResolvedValue(completedImport),
      countCanonicalRecordsByImportIds: jest
        .fn()
        .mockResolvedValue(new Map([['import-1', 4]])),
    };
    const queue = {
      getJob: jest.fn().mockResolvedValue(null),
      add: jest.fn().mockResolvedValue(undefined),
    };
    const service = new RegistryImportService(
      repository as never,
      queue as never,
    );
    const user = {
      userId: 'user-1',
      email: 'user@example.test',
      sessionId: 'session-1',
      role: 'USER',
    } as const;
    const assignments = requiredFields.map((spec, sourceColumnIndex) => ({
      field: spec.field,
      sourceColumnIndex,
    }));

    const result = await service.confirmMapping(user, 'import-1', {
      revision: 4,
      assignments,
    });

    expect(result.status).toBe('completed');
    expect(result.savedRowCount).toBe(4);
    expect(result.duplicateRowCount).toBe(6);
    expect(repository.countCanonicalRecordsByImportIds).toHaveBeenCalledWith([
      'import-1',
    ]);
  });
});
