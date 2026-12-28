import { Prisma } from '@prisma/client';
import { BuyersRepository } from './buyers/buyers.repository';
import type { BuyersAnalyticsBaseScope } from './buyers/types/buyers.types';
import { OverviewRepository } from './overview/overview.repository';
import type { AnalyticsBaseScope } from './overview/types/overview.types';
import { ProductsRepository } from './products/products.repository';
import type { ProductsAnalyticsBaseScope } from './products/types/products.types';
import { SuppliersRepository } from './suppliers/suppliers.repository';
import type { SuppliersAnalyticsBaseScope } from './suppliers/types/suppliers.types';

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

type ScopeFixture = {
  userId: string;
  dateRange: { from: Date; to: Date };
  filters: Record<string, string[]>;
};

type QueryRawMock = jest.Mock<Promise<unknown[]>, [Prisma.Sql]>;

type RepositoryCase = {
  name: string;
  scope: ScopeFixture;
  ownFilterByDimension: Record<FilterOptionsDimension, string>;
  invoke: (
    queryRaw: QueryRawMock,
    scope: ScopeFixture,
    dimension: FilterOptionsDimension,
    options: FilterOptions,
  ) => Promise<unknown>;
};

const dimensions: FilterOptionsDimension[] = [
  'buyers',
  'suppliers',
  'buyerRegions',
  'uktzed',
  'products',
];

const dateFrom = new Date('2026-01-01T00:00:00.000Z');
const dateTo = new Date('2026-12-31T23:59:59.999Z');

const optionFilters = {
  buyerTaxNumbers: ['own-buyer', 'other-buyer'],
  supplierTaxNumbers: ['own-supplier', 'other-supplier'],
  buyerRegionCodes: [
    'own-region-filter-sentinel',
    'other-region-filter-sentinel',
  ],
  uktzedValues: ['own-uktzed', 'other-uktzed'],
};

const makeScope = (
  productsKey: 'products' | 'normalizedProducts',
): ScopeFixture => ({
  userId: 'scope-user',
  dateRange: { from: dateFrom, to: dateTo },
  filters: {
    ...optionFilters,
    [productsKey]: ['own-product', 'other-product'],
  },
});

const repositoryCases: RepositoryCase[] = [
  {
    name: 'OverviewRepository',
    scope: makeScope('normalizedProducts'),
    ownFilterByDimension: {
      buyers: 'buyerTaxNumbers',
      suppliers: 'supplierTaxNumbers',
      buyerRegions: 'buyerRegionCodes',
      uktzed: 'uktzedValues',
      products: 'normalizedProducts',
    },
    invoke: (queryRaw, scope, dimension, options) =>
      new OverviewRepository({ $queryRaw: queryRaw } as never).getFilterOptions(
        scope as unknown as AnalyticsBaseScope,
        dimension,
        options,
      ),
  },
  {
    name: 'BuyersRepository',
    scope: makeScope('products'),
    ownFilterByDimension: {
      buyers: 'buyerTaxNumbers',
      suppliers: 'supplierTaxNumbers',
      buyerRegions: 'buyerRegionCodes',
      uktzed: 'uktzedValues',
      products: 'products',
    },
    invoke: (queryRaw, scope, dimension, options) =>
      new BuyersRepository({ $queryRaw: queryRaw } as never).getFilterOptions(
        scope as unknown as BuyersAnalyticsBaseScope,
        dimension,
        options,
      ),
  },
  {
    name: 'SuppliersRepository',
    scope: makeScope('products'),
    ownFilterByDimension: {
      buyers: 'buyerTaxNumbers',
      suppliers: 'supplierTaxNumbers',
      buyerRegions: 'buyerRegionCodes',
      uktzed: 'uktzedValues',
      products: 'products',
    },
    invoke: (queryRaw, scope, dimension, options) =>
      new SuppliersRepository({
        $queryRaw: queryRaw,
      } as never).getFilterOptions(
        scope as unknown as SuppliersAnalyticsBaseScope,
        dimension,
        options,
      ),
  },
  {
    name: 'ProductsRepository',
    scope: makeScope('normalizedProducts'),
    ownFilterByDimension: {
      buyers: 'buyerTaxNumbers',
      suppliers: 'supplierTaxNumbers',
      buyerRegions: 'buyerRegionCodes',
      uktzed: 'uktzedValues',
      products: 'normalizedProducts',
    },
    invoke: (queryRaw, scope, dimension, options) =>
      new ProductsRepository({ $queryRaw: queryRaw } as never).getFilterOptions(
        scope as unknown as ProductsAnalyticsBaseScope,
        dimension,
        options,
      ),
  },
];

for (const repositoryCase of repositoryCases) {
  describe(`${repositoryCase.name} filter options scope`, () => {
    it.each(dimensions)(
      '%s ignores dates and its own selection, keeps other filters, and uses stable ordering',
      async (dimension) => {
        const queryRaw: QueryRawMock = jest
          .fn<Promise<unknown[]>, [Prisma.Sql]>()
          .mockResolvedValue([]);
        const originalScope = structuredClone(repositoryCase.scope);
        const options = { page: 1, limit: 17 };

        await repositoryCase.invoke(
          queryRaw,
          repositoryCase.scope,
          dimension,
          options,
        );

        await repositoryCase.invoke(queryRaw, repositoryCase.scope, dimension, {
          ...options,
          page: 2,
        });

        expect(repositoryCase.scope).toEqual(originalScope);
        expect(queryRaw).toHaveBeenCalledTimes(2);

        const queries = queryRaw.mock.calls.map(([query]) => query);
        const orderClauses = queries.map((query) => {
          const normalizedSql = query.sql.replaceAll(/\s+/gu, ' ');
          const orderClause =
            normalizedSql.match(/ORDER BY (.+?) LIMIT/iu)?.[1];

          expect(query.values).toContain(repositoryCase.scope.userId);
          expect(query.values).not.toContain(dateFrom);
          expect(query.values).not.toContain(dateTo);
          for (const ownValue of repositoryCase.scope.filters[
            repositoryCase.ownFilterByDimension[dimension]
          ] ?? []) {
            expect(query.values).not.toContain(ownValue);
          }

          for (const [filter, values] of Object.entries(
            repositoryCase.scope.filters,
          )) {
            if (filter !== repositoryCase.ownFilterByDimension[dimension]) {
              expect(query.values).toContain(values[1]);
            }
          }

          expect(normalizedSql).toContain('record."is_canonical" = TRUE');
          expect(normalizedSql).toContain(
            'COALESCE(record."is_excluded", FALSE) = FALSE',
          );
          expect(normalizedSql).toContain('OFFSET ?');
          expect(orderClause).toMatch(
            /(?:filtered\.)?(?:value|region_code) ASC$/iu,
          );

          return orderClause;
        });

        expect(orderClauses[0]).toBe(orderClauses[1]);
        expect(queries[0]?.values.slice(-2)).toEqual([17, 0]);
        expect(queries[1]?.values.slice(-2)).toEqual([17, 17]);
      },
    );

    it('includes missing region codes as one unknown option and searches its label', async () => {
      const queryRaw: QueryRawMock = jest
        .fn<Promise<unknown[]>, [Prisma.Sql]>()
        .mockResolvedValue([{ regionCode: 'unknown', totalCount: 1 }]);

      const result = (await repositoryCase.invoke(
        queryRaw,
        repositoryCase.scope,
        'buyerRegions',
        { search: 'Не визначено', page: 1, limit: 10 },
      )) as FilterOptionsResponse;

      expect(result.items).toEqual([
        { value: 'unknown', label: 'Не визначено' },
      ]);
      expect(result.total).toBe(1);

      const sql = queryRaw.mock.calls[0]?.[0].sql.replaceAll(/\s+/gu, ' ');
      expect(sql).toContain('COALESCE(');
      expect(queryRaw.mock.calls[0]?.[0].values).toContain('unknown');
    });

    it('matches the unknown region selection against missing and unknown source codes', async () => {
      const queryRaw: QueryRawMock = jest
        .fn<Promise<unknown[]>, [Prisma.Sql]>()
        .mockResolvedValue([]);
      const scope = structuredClone(repositoryCase.scope);
      scope.filters.buyerRegionCodes = ['unknown'];

      await repositoryCase.invoke(queryRaw, scope, 'products', {
        page: 1,
        limit: 10,
      });

      const query = queryRaw.mock.calls[0]?.[0];
      expect(query?.sql).toContain('COALESCE(');
      expect(query?.values).toContain('unknown');
    });
  });
}

describe('rankings and export retain primary-company and region filters', () => {
  it.each(['buyers', 'suppliers'] as const)(
    '%s repository applies the region alongside the selected primary company',
    async (module) => {
      const queryRaw: QueryRawMock = jest
        .fn<Promise<unknown[]>, [Prisma.Sql]>()
        .mockResolvedValue([]);
      const filters = {
        buyerTaxNumbers: ['1234567890123'],
        supplierTaxNumbers: ['3210987654321'],
        buyerRegionCodes: ['10'],
        uktzedValues: [],
        products: [],
      };

      if (module === 'buyers') {
        const repository = new BuyersRepository({
          $queryRaw: queryRaw,
        } as never);
        const scope = {
          userId: 'scope-user',
          dateRange: { from: dateFrom, to: dateTo },
          filters,
        } as unknown as BuyersAnalyticsBaseScope;

        await repository.getSupplierRankings(scope, { page: 1, limit: 5 });
        await repository.getBuyersTableExport(scope, {
          timeGrain: 'MONTH',
          sortBy: 'period',
          sortDirection: 'desc',
        });
      } else {
        const repository = new SuppliersRepository({
          $queryRaw: queryRaw,
        } as never);
        const scope = {
          userId: 'scope-user',
          dateRange: { from: dateFrom, to: dateTo },
          filters,
        } as unknown as SuppliersAnalyticsBaseScope;

        await repository.getBuyerRankings(scope, { page: 1, limit: 5 });
        await repository.getSuppliersTableExport(scope, {
          timeGrain: 'MONTH',
          sortBy: 'period',
          sortDirection: 'desc',
        });
      }

      expect(queryRaw).toHaveBeenCalledTimes(2);
      for (const [query] of queryRaw.mock.calls) {
        expect(query.values).toContain('10');
        expect(query.values).toContain('1234567890123');
        expect(query.values).toContain('3210987654321');
      }
    },
  );
});
