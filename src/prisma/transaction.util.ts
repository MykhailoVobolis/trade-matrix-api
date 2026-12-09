import { Prisma, PrismaClient } from '@prisma/client';

const EMAIL_LOCK_NAMESPACE = 91_407_121;
const MAX_TRANSACTION_RETRIES = 3;

export async function withEmailLockTransaction<T>(
  prisma: Pick<PrismaClient, '$transaction'>,
  normalizedEmail: string,
  operation: (transaction: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      // Read committed refreshes the snapshot after an advisory-lock wait.
      return await prisma.$transaction(
        async (transaction) => {
          await lockEmailForTransaction(transaction, normalizedEmail);
          return operation(transaction);
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        },
      );
    } catch (error) {
      const canRetry =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2034' &&
        attempt < MAX_TRANSACTION_RETRIES;

      if (!canRetry) {
        throw error;
      }
    }
  }
}

export async function lockEmailForTransaction(
  transaction: Prisma.TransactionClient,
  normalizedEmail: string,
): Promise<void> {
  await transaction.$queryRaw(
    Prisma.sql`WITH lock_result AS MATERIALIZED (
      SELECT pg_advisory_xact_lock(${EMAIL_LOCK_NAMESPACE}::integer, hashtext(${normalizedEmail})) AS acquired
    )
    SELECT 1::integer AS locked FROM lock_result`,
  );
}
