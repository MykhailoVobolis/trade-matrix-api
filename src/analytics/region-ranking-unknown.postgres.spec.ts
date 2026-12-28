import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { BuyersRepository } from './buyers/buyers.repository';
import { SuppliersRepository } from './suppliers/suppliers.repository';

const databaseUrl = process.env.TEST_DATABASE_URL;
const postgres = databaseUrl ? describe : describe.skip;

postgres('explicit unknown region ranking PostgreSQL contract', () => {
  let prisma: PrismaClient;
  beforeAll(() => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it.each(['buyers', 'suppliers'] as const)(
    '%s includes missing codes in current and comparison rankings only when unknown is selected',
    async (module) => {
      const capture = jest
        .fn<Promise<unknown[]>, [Prisma.Sql]>()
        .mockResolvedValue([]);
      const scope = {
        userId: 'fixture-user',
        dateRange: { from: new Date('2026-01-01'), to: new Date('2026-12-31') },
        filters: {
          buyerTaxNumbers: [],
          supplierTaxNumbers: [],
          products: [],
          uktzedValues: [],
          buyerRegionCodes: ['unknown'],
        },
      };
      // A CTE shadows RegistryRecord only inside these SELECTs; no persisted fixtures.
      const fixture = Prisma.sql`
      "RegistryRecord" AS (
        SELECT region AS buyer_region_code, 'fixture-user'::text AS "userId",
          TRUE AS is_canonical, FALSE AS is_excluded,
          '2026-06-01'::timestamp AS invoice_date,
          '12345678'::text AS buyer_tax_number, 'Buyer'::text AS buyer_name,
          '87654321'::text AS seller_tax_number, 'Supplier'::text AS seller_name,
          10::numeric AS supply_amount_without_vat, 2::numeric AS vat_amount
        FROM (VALUES (NULL::text), (''), ('   '), ('unknown'), ('bad-code'), ('10')) AS codes(region)
      ),
    `;
      for (const regions of [['unknown'], ['10', 'unknown'], []]) {
        scope.filters.buyerRegionCodes = regions;
        capture.mockClear();
        if (module === 'buyers') {
          const repository = new BuyersRepository({
            $queryRaw: capture,
          } as never);
          await repository.getBuyerRegionRankings(scope, {
            page: 1,
            limit: 10,
          });
          await repository.getBuyerRegionRankingComparisonAmounts(scope, [
            'unknown',
          ]);
        } else {
          const repository = new SuppliersRepository({
            $queryRaw: capture,
          } as never);
          await repository.getRegionRankings(scope, { page: 1, limit: 10 });
          await repository.getRegionRankingComparisonAmounts(scope, [
            'unknown',
          ]);
        }
        for (const [query] of capture.mock.calls) {
          // Captured SQL belongs to this invocation; retain parameter bindings.
          query.strings[0] = query.strings[0].replace(/^\s*WITH\s+/u, '');
          const statement = Prisma.sql`WITH ${fixture} ${query}`;
          const rows = await prisma.$transaction(async (tx) => {
            await tx.$executeRaw`SET TRANSACTION READ ONLY`;
            return tx.$queryRaw<
              Array<{ regionCode: string; amount: Prisma.Decimal }>
            >(statement);
          });
          const unknown = rows.find((row) => row.regionCode === 'unknown');
          // Baseline excludes the three missing values, but retains invalid/literal unknown.
          expect(Number(unknown?.amount)).toBe(regions.length ? 60 : 24);
        }
      }
    },
    30_000,
  );
});
