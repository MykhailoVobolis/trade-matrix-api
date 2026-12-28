import { Prisma, PrismaClient, RegistryImportStatus } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { randomUUID } from 'crypto';
import { REGISTRY_IMPORT_MAX_FILE_SIZE_BYTES } from './constants/registry-import.constants';
import { RegistryImportRepository } from './registry-import.repository';

const databaseUrl = process.env.TEST_DATABASE_URL;
const postgres = databaseUrl ? describe : describe.skip;

postgres('registry import admission PostgreSQL contract', () => {
  let prisma: PrismaClient;
  let userId: string;

  beforeAll(async () => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
    const user = await prisma.user.create({
      data: {
        email: `registry-admission-${randomUUID()}@example.test`,
        firstName: 'Registry',
        lastName: 'Admission',
      },
      select: { id: true },
    });
    userId = user.id;
  });

  afterAll(async () => {
    try {
      if (userId) await prisma.user.delete({ where: { id: userId } });
    } finally {
      await prisma?.$disconnect();
    }
  });

  it('commits a parent and a near-limit payload together', async () => {
    const content = Buffer.alloc(REGISTRY_IMPORT_MAX_FILE_SIZE_BYTES, 1);
    const repository = new RegistryImportRepository(prisma as never);
    const result = await repository.createImportWithPayloadUnlessDuplicate(
      {
        userId,
        originalFileName: 'large.csv',
        contentHash: randomUUID(),
        fileSizeBytes: BigInt(content.length),
        status: RegistryImportStatus.queued,
      },
      content,
    );

    expect(result.duplicate).toBe(false);
    const payload = await prisma.$queryRaw<Array<{ byteCount: number }>>`
      SELECT octet_length("content")::integer AS "byteCount"
      FROM "RegistryImportPayload"
      WHERE "import_id" = ${result.record.id}
    `;
    expect(payload).toEqual([{ byteCount: content.length }]);
  }, 200_000);

  it('rolls back the parent when payload creation fails', async () => {
    const contentHash = randomUUID();
    const content = Buffer.from('rollback fixture');
    const failure = new Error('injected payload write failure');
    const failingPrisma = {
      $transaction: <T>(
        work: (tx: Prisma.TransactionClient) => Promise<T>,
        options: { maxWait: number; timeout: number },
      ) =>
        prisma.$transaction(
          (tx) =>
            work(
              new Proxy(tx, {
                get(target, property) {
                  if (property === 'registryImportPayload') {
                    return new Proxy(target.registryImportPayload, {
                      get(delegate, operation) {
                        if (operation === 'create') {
                          return () => Promise.reject(failure);
                        }
                        return Reflect.get(delegate, operation) as unknown;
                      },
                    });
                  }
                  return Reflect.get(target, property) as unknown;
                },
              }),
            ),
          options,
        ),
    };
    const repository = new RegistryImportRepository(failingPrisma as never);

    await expect(
      repository.createImportWithPayloadUnlessDuplicate(
        {
          userId,
          originalFileName: 'rollback.csv',
          contentHash,
          fileSizeBytes: BigInt(content.length),
          status: RegistryImportStatus.queued,
        },
        content,
      ),
    ).rejects.toThrow(failure);

    expect(
      await prisma.registryImport.count({ where: { userId, contentHash } }),
    ).toBe(0);
  });
});
