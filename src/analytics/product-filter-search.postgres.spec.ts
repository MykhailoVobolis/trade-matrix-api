import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { buildProductNameSearchSql } from './product-filter-search.util';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithPostgres = testDatabaseUrl ? describe : describe.skip;

describeWithPostgres('product filter search PostgreSQL contract', () => {
  let prisma: PrismaClient | undefined;

  beforeAll(() => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: testDatabaseUrl! }),
    });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('matches reversed terms and counts matching rows before pagination', async () => {
    const productNames = [
      '10W-40 API CI-4/SL',
      '10W-40 CI-4/SL',
      'CI-4 additive oil 10W-40',
      '10W-40 API SL',
      'CI-4 additive oil',
    ];
    const searchSql = buildProductNameSearchSql(
      Prisma.sql`grouped.value`,
      'ci-4 10w-40',
    );
    const productNameValues = Prisma.join(
      productNames.map((name) => Prisma.sql`(${name})`),
      ', ',
    );
    const fetchPage = (offset: number) =>
      prisma!.$queryRaw<
        Array<{ value: string; totalCount: bigint | number }>
      >(Prisma.sql`
        WITH grouped(value) AS (
          VALUES ${productNameValues}
        ),
        filtered AS (
          SELECT grouped.value
          FROM grouped
          WHERE ${searchSql}
        ),
        paginated AS (
          SELECT
            filtered.value,
            COUNT(*) OVER() AS "totalCount"
          FROM filtered
          ORDER BY filtered.value ASC
          LIMIT ${2}
          OFFSET ${offset}
        )
        SELECT paginated.value, paginated."totalCount"
        FROM paginated
      `);

    const firstPage = await fetchPage(0);
    const secondPage = await fetchPage(2);

    expect(firstPage).toHaveLength(2);
    expect(secondPage).toHaveLength(1);
    expect(Number(firstPage[0]?.totalCount)).toBe(3);
    expect(Number(secondPage[0]?.totalCount)).toBe(3);
    expect([...firstPage, ...secondPage].map((row) => row.value)).toEqual([
      '10W-40 API CI-4/SL',
      '10W-40 CI-4/SL',
      'CI-4 additive oil 10W-40',
    ]);
  });
});
