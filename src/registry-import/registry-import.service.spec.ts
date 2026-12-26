jest.mock('@nestjs/bullmq', () => ({
  InjectQueue: () => () => undefined,
}));

import { GoneException } from '@nestjs/common';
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
    confirmedAssignments: null,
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

describe('RegistryImportService column mapping', () => {
  const repository = {} as never;
  const queue = { add: jest.fn() } as never;
  const service = new RegistryImportService(repository, queue);
  const internals = service as unknown as ServiceInternals;

  const requiredHeaders = () =>
    REGISTRY_IMPORT_COLUMN_SPECS.filter((spec) => spec.required).map(
      (spec) => spec.header,
    );

  it('treats both document numbers as required mapping targets with no optional targets', () => {
    expect(REGISTRY_IMPORT_COLUMN_SPECS).toHaveLength(15);
    expect(REGISTRY_IMPORT_COLUMN_SPECS.every((spec) => spec.required)).toBe(
      true,
    );
    expect(REGISTRY_IMPORT_COLUMN_SPECS.map((spec) => spec.field)).toEqual(
      expect.arrayContaining(['registrationNumber', 'invoiceNumber']),
    );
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

  it('requires both document number columns and sends missing ones to mapping review', () => {
    const headers = requiredHeaders().filter(
      (header) => header !== 'Реєстраційний №' && header !== 'Номер ПН/РК',
    );
    const result = internals.analyzeColumnMapping(headers, [], 'Sheet1');

    expect(result.needsReview).toBe(true);
    expect(result.unresolvedRequiredFields).toEqual(
      expect.arrayContaining(['registrationNumber', 'invoiceNumber']),
    );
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
    expect(parsed.rows[3][0]).toBe('2024-01-02');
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
    expect(parsed.rows[3][0]).toBe('2024-01-02');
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

    expect(internals.getHeaderRowIndex(parsed.rows)).toBe(1);
    expect(parsed.rows[2]).toEqual(['2024-01-01', 'Пшениця']);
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
