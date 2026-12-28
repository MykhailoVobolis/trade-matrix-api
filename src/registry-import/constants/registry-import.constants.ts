export const REGISTRY_IMPORT_MAX_FILES = 10;
export const REGISTRY_IMPORT_MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024;
export const REGISTRY_IMPORT_MAX_TOTAL_SIZE_BYTES = 50 * 1024 * 1024;
export const REGISTRY_IMPORT_MAPPING_DICTIONARY_VERSION = '2';
export const REGISTRY_IMPORT_MAPPING_EXPIRY_BATCH_SIZE = 100;
export const REGISTRY_IMPORT_UPLOAD_RECEIVE_TIMEOUT_MS = 5 * 60 * 1000;
export const REGISTRY_IMPORT_INSERT_BATCH_SIZE = 1000;
// Admission can write the full 20 MiB payload while holding the content-hash lock.
export const REGISTRY_IMPORT_ADMISSION_TRANSACTION_OPTIONS = {
  maxWait: 10_000,
  timeout: 180_000,
} as const;
// Fenced batches write at most 1000 indexed rows per transaction.
export const REGISTRY_IMPORT_PERSISTENCE_TRANSACTION_OPTIONS = {
  maxWait: 10_000,
  timeout: 30_000,
} as const;
// Reconciliation includes all batches and advisory-lock waits in one atomic unit.
export const REGISTRY_IMPORT_RECONCILIATION_TRANSACTION_OPTIONS = {
  maxWait: 10_000,
  timeout: 120_000,
} as const;
export const REGISTRY_IMPORT_QUEUE_ATTEMPTS = 3;
export const REGISTRY_IMPORT_QUEUE_BACKOFF_MS = 5000;
export const REGISTRY_IMPORT_JOB_TIMEOUT_MS = 30 * 60 * 1000;
export const REGISTRY_IMPORT_STALE_TIMEOUT_MS =
  REGISTRY_IMPORT_JOB_TIMEOUT_MS * 2;
export const REGISTRY_IMPORT_SUPPORTED_EXTENSIONS = ['.xlsx', '.csv'] as const;

export type RegistryRecordField =
  | 'sellerRegionCode'
  | 'sellerDistrictCode'
  | 'sellerTaxNumber'
  | 'sellerIpn'
  | 'sellerName'
  | 'sellerStatus'
  | 'buyerRegionCode'
  | 'buyerDistrictCode'
  | 'buyerTaxNumber'
  | 'buyerIpn'
  | 'buyerName'
  | 'buyerStatus'
  | 'registrationNumber'
  | 'invoiceNumber'
  | 'invoiceDate'
  | 'registrationDate'
  | 'erpnStatus'
  | 'isExcluded'
  | 'totalAmountPayable'
  | 'totalVatAmount'
  | 'supplyAmount20'
  | 'supplyAmount14'
  | 'supplyAmount7'
  | 'adjustmentCount'
  | 'adjustmentAmount'
  | 'unitPriceDeclared'
  | 'itemDescription'
  | 'uktzedCode'
  | 'dkppCode'
  | 'unitName'
  | 'quantity'
  | 'unitPriceActual'
  | 'supplyAmountWithoutVat'
  | 'vatAmount';

export type RegistryImportColumnSpec = {
  field: RegistryRecordField;
  header: string;
  occurrence: number;
};

export const REGISTRY_IMPORT_ALL_COLUMN_SPECS: RegistryImportColumnSpec[] = [
  {
    field: 'sellerRegionCode',
    header: 'Область (Продавець)',
    occurrence: 1,
  },
  { field: 'sellerDistrictCode', header: 'Район (Продавець)', occurrence: 1 },
  {
    field: 'sellerTaxNumber',
    header: 'Податковий № (Продавець)',
    occurrence: 1,
  },
  { field: 'sellerIpn', header: 'ІПН (Продавець)', occurrence: 1 },
  {
    field: 'sellerName',
    header: 'Найменування/ПІБ (Продавець)',
    occurrence: 1,
  },
  { field: 'sellerStatus', header: 'Стан (Продавець)', occurrence: 1 },
  { field: 'buyerRegionCode', header: 'Область (Покупець)', occurrence: 1 },
  { field: 'buyerDistrictCode', header: 'Район (Покупець)', occurrence: 1 },
  {
    field: 'buyerTaxNumber',
    header: 'Податковий № (Покупець)',
    occurrence: 1,
  },
  { field: 'buyerIpn', header: 'ІПН (Покупець)', occurrence: 1 },
  {
    field: 'buyerName',
    header: 'Найменування/ПІБ (Покупець)',
    occurrence: 1,
  },
  { field: 'buyerStatus', header: 'Стан (Покупець)', occurrence: 1 },
  { field: 'registrationNumber', header: 'Реєстраційний №', occurrence: 1 },
  { field: 'invoiceNumber', header: 'Номер ПН/РК', occurrence: 1 },
  { field: 'invoiceDate', header: 'Дата виписки', occurrence: 1 },
  { field: 'registrationDate', header: 'Дата реєстрації', occurrence: 1 },
  { field: 'erpnStatus', header: 'Статус в ЄРПН', occurrence: 1 },
  { field: 'isExcluded', header: 'Виключено', occurrence: 1 },
  {
    field: 'totalAmountPayable',
    header: 'Загальна сума коштів що підлягає сплаті',
    occurrence: 1,
  },
  { field: 'totalVatAmount', header: 'Загальна сума ПДВ', occurrence: 1 },
  {
    field: 'supplyAmount20',
    header: 'Обсяг операцій за ставкою 20%',
    occurrence: 1,
  },
  {
    field: 'supplyAmount14',
    header: 'Обсяг операцій за ставкою 14%',
    occurrence: 1,
  },
  {
    field: 'supplyAmount7',
    header: 'Обсяг операцій за ставкою 7%',
    occurrence: 1,
  },
  { field: 'adjustmentCount', header: 'Кількість РК', occurrence: 1 },
  { field: 'adjustmentAmount', header: 'Сума коригування', occurrence: 1 },
  {
    field: 'unitPriceDeclared',
    header: 'Ціна постачання одиниці товару/послуги без ПДВ',
    occurrence: 1,
  },
  {
    field: 'itemDescription',
    header: 'Номенклатура товарів/послуг',
    occurrence: 1,
  },
  { field: 'uktzedCode', header: 'Код УКТЗЕД', occurrence: 1 },
  { field: 'dkppCode', header: 'Код ДКПП', occurrence: 1 },
  {
    field: 'unitName',
    header: 'Одиниця виміру товару/ послуги',
    occurrence: 1,
  },
  { field: 'quantity', header: 'Кількість (об’єм, обсяг)', occurrence: 1 },
  {
    field: 'unitPriceActual',
    header: 'Ціна постачання одиниці товару/послуги без ПДВ',
    occurrence: 2,
  },
  {
    field: 'supplyAmountWithoutVat',
    header: 'Обсяги постачання без ПДВ',
    occurrence: 1,
  },
  { field: 'vatAmount', header: 'Сума ПДВ', occurrence: 1 },
];

export type RegistryImportExpectedType = 'text' | 'date' | 'decimal';

export type RegistryImportFieldPolicy = RegistryImportColumnSpec & {
  required: boolean;
  expectedType: RegistryImportExpectedType;
  synonyms: string[];
};

const REQUIRED_FIELDS = new Set<RegistryRecordField>([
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

export const REGISTRY_IMPORT_COLUMN_SPECS: RegistryImportFieldPolicy[] =
  REGISTRY_IMPORT_ALL_COLUMN_SPECS.filter(({ field }) =>
    REQUIRED_FIELDS.has(field),
  ).map((column) => ({
    ...column,
    required: true,
    expectedType:
      column.field === 'invoiceDate'
        ? 'date'
        : [
              'quantity',
              'unitPriceActual',
              'supplyAmountWithoutVat',
              'vatAmount',
            ].includes(column.field)
          ? 'decimal'
          : 'text',
    synonyms:
      column.field === 'supplyAmountWithoutVat'
        ? ['Сума без ПДВ', 'Обсяг без ПДВ']
        : [],
  }));

export const REGISTRY_IMPORT_IGNORED_HEADERS =
  REGISTRY_IMPORT_ALL_COLUMN_SPECS.filter(
    ({ field }) => !REQUIRED_FIELDS.has(field),
  ).map(({ header }) => header);

export const REGISTRY_IMPORT_REQUIRED_HEADERS =
  REGISTRY_IMPORT_COLUMN_SPECS.filter((column) => column.required).map(
    (column) => column.header,
  );
