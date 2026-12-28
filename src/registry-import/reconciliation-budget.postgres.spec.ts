import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { REGISTRY_IMPORT_RECONCILIATION_TRANSACTION_OPTIONS } from './constants/registry-import.constants';

const databaseUrl = process.env.TEST_DATABASE_URL;
const postgres = databaseUrl ? describe : describe.skip;

postgres('reconciliation transaction budget PostgreSQL contract', () => {
  let prisma: PrismaClient;
  beforeAll(() => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('survives a same-key lock wait longer than the former five-second budget', async () => {
    let signalLocked: () => void = () => {};
    const locked = new Promise<void>((resolve) => {
      signalLocked = resolve;
    });
    const key = Math.floor(Math.random() * 2_000_000_000);
    const holder = prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(73421, ${key}::integer)`;
      signalLocked();
      await tx.$executeRaw`SELECT pg_sleep(6)`;
    }, REGISTRY_IMPORT_RECONCILIATION_TRANSACTION_OPTIONS);
    const waiter = (async () => {
      await locked;
      return prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(73421, ${key}::integer)`;
        return tx.$queryRaw<
          Array<{ value: number }>
        >`SELECT 1::integer AS value`;
      }, REGISTRY_IMPORT_RECONCILIATION_TRANSACTION_OPTIONS);
    })();
    // Resolve the barrier on connection failures too; both promises are always observed.
    void holder.catch(() => {
      signalLocked();
    });
    const [, result] = await Promise.all([holder, waiter]);
    expect(result).toEqual([{ value: 1 }]);
  }, 30_000);
});
