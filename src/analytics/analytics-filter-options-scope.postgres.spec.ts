import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { BuyersRepository } from './buyers/buyers.repository';
import type { BuyersAnalyticsBaseScope } from './buyers/types/buyers.types';
import { OverviewRepository } from './overview/overview.repository';
import type { AnalyticsBaseScope } from './overview/types/overview.types';
import { ProductsRepository } from './products/products.repository';
import type { ProductsAnalyticsBaseScope } from './products/types/products.types';
import { SuppliersRepository } from './suppliers/suppliers.repository';
import type { SuppliersAnalyticsBaseScope } from './suppliers/types/suppliers.types';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithPostgres = testDatabaseUrl ? describe : describe.skip;

type FilterOptionsDimension =
  'buyers' | 'suppliers' | 'buyerRegions' | 'uktzed' | 'products';

type FilterOptions = {
  search?: string;
  page: number;
  limit: number;
};

type FilterOptionsResponse = {
  items: Array<{ value: string; label: string | null }>;
  total: number;
};

type DateRange = { from: Date; to: Date };

type RepositoryCase = {
  name: string;
  invoke: (
    prisma: PrismaClient,
    userId: string,
    dateRange: DateRange,
    dimension: FilterOptionsDimension,
    options: FilterOptions,
  ) => Promise<FilterOptionsResponse>;
};

const dimensions: FilterOptionsDimension[] = [
  'buyers',
  'suppliers',
  'buyerRegions',
  'uktzed',
  'products',
];

const repositoryCases: RepositoryCase[] = [
  {
    name: 'OverviewRepository',
    invoke: (prisma, userId, dateRange, dimension, options) =>
      new OverviewRepository(prisma as never).getFilterOptions(
        {
          userId,
          dateRange,
          filters: {
            buyerTaxNumbers: [],
            supplierTaxNumbers: [],
            buyerRegionCodes: [],
            uktzedValues: [],
            normalizedProducts: [],
          },
        } satisfies AnalyticsBaseScope,
        dimension,
        options,
      ),
  },
  {
    name: 'BuyersRepository',
    invoke: (prisma, userId, dateRange, dimension, options) =>
      new BuyersRepository(prisma as never).getFilterOptions(
        {
          userId,
          dateRange,
          filters: {
            buyerTaxNumbers: [],
            supplierTaxNumbers: [],
            buyerRegionCodes: [],
            uktzedValues: [],
            products: [],
          },
        } satisfies BuyersAnalyticsBaseScope,
        dimension,
        options,
      ),
  },
  {
    name: 'SuppliersRepository',
    invoke: (prisma, userId, dateRange, dimension, options) =>
      new SuppliersRepository(prisma as never).getFilterOptions(
        {
          userId,
          dateRange,
          filters: {
            supplierTaxNumbers: [],
            buyerTaxNumbers: [],
            buyerRegionCodes: [],
            uktzedValues: [],
            products: [],
          },
        } satisfies SuppliersAnalyticsBaseScope,
        dimension,
        options,
      ),
  },
  {
    name: 'ProductsRepository',
    invoke: (prisma, userId, dateRange, dimension, options) =>
      new ProductsRepository(prisma as never).getFilterOptions(
        {
          userId,
          dateRange,
          filters: {
            buyerTaxNumbers: [],
            supplierTaxNumbers: [],
            buyerRegionCodes: [],
            uktzedValues: [],
            normalizedProducts: [],
          },
        } satisfies ProductsAnalyticsBaseScope,
        dimension,
        options,
      ),
  },
];

describeWithPostgres(
  'analytics filter option scope PostgreSQL contract',
  () => {
    let prisma: PrismaClient | undefined;
    let userId: string;
    let firstDate: Date;
    let lastDate: Date;

    beforeAll(async () => {
      jest.setTimeout(120_000);
      prisma = new PrismaClient({
        adapter: new PrismaPg({ connectionString: testDatabaseUrl! }),
      });

      const [sample] = await prisma.$queryRaw<
        Array<{ userId: string; firstDate: Date; lastDate: Date }>
      >(Prisma.sql`
      SELECT
        record."userId" AS "userId",
        MIN(record."invoice_date") AS "firstDate",
        MAX(record."invoice_date") AS "lastDate"
      FROM "RegistryRecord" AS record
      WHERE record."is_canonical" = TRUE
        AND COALESCE(record."is_excluded", FALSE) = FALSE
        AND record."invoice_date" IS NOT NULL
      GROUP BY record."userId"
      HAVING COUNT(DISTINCT record."invoice_date"::date) > 1
      ORDER BY COUNT(*) DESC
      LIMIT 1
    `);

      expect(Boolean(sample)).toBe(true);
      userId = sample.userId;
      firstDate = sample.firstDate;
      lastDate = sample.lastDate;
    });

    afterAll(async () => {
      await prisma?.$disconnect();
    });

    for (const repositoryCase of repositoryCases) {
      for (const dimension of dimensions) {
        it(`${repositoryCase.name} ${dimension} returns the same page across different date windows and stable consecutive pages`, async () => {
          const dayRange = (date: Date): DateRange => {
            const from = new Date(date);
            from.setUTCHours(0, 0, 0, 0);
            const to = new Date(date);
            to.setUTCHours(23, 59, 59, 999);

            return { from, to };
          };
          const allDates: DateRange = {
            from: dayRange(firstDate).from,
            to: dayRange(lastDate).to,
          };
          const firstDay = dayRange(firstDate);
          const lastDay = dayRange(lastDate);
          const options = { page: 1, limit: 20 };

          const firstDatePage = await repositoryCase.invoke(
            prisma!,
            userId,
            firstDay,
            dimension,
            options,
          );
          const lastDatePage = await repositoryCase.invoke(
            prisma!,
            userId,
            lastDay,
            dimension,
            options,
          );
          const allDatesFirstPage = await repositoryCase.invoke(
            prisma!,
            userId,
            allDates,
            dimension,
            options,
          );
          const allDatesSecondPage = await repositoryCase.invoke(
            prisma!,
            userId,
            allDates,
            dimension,
            { ...options, page: 2 },
          );
          const repeatedFirstPage = await repositoryCase.invoke(
            prisma!,
            userId,
            allDates,
            dimension,
            options,
          );

          const pageMatchesAcrossDates =
            firstDatePage.total === lastDatePage.total &&
            JSON.stringify(firstDatePage.items) ===
              JSON.stringify(lastDatePage.items);
          const pageIsDeterministic =
            allDatesFirstPage.total === repeatedFirstPage.total &&
            JSON.stringify(allDatesFirstPage.items) ===
              JSON.stringify(repeatedFirstPage.items);
          const firstPageValues = new Set(
            allDatesFirstPage.items.map((item) => item.value),
          );
          const pagesDoNotOverlap = allDatesSecondPage.items.every(
            (item) => !firstPageValues.has(item.value),
          );

          expect(pageMatchesAcrossDates).toBe(true);
          expect(pageIsDeterministic).toBe(true);
          expect(pagesDoNotOverlap).toBe(true);
        });
      }
    }
  },
);
