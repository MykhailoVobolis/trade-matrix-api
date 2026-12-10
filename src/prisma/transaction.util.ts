import { Prisma, PrismaClient } from '@prisma/client';

const EMAIL_LOCK_NAMESPACE = 91_407_121;
const REGISTRATION_POLICY_LOCK_NAMESPACE = 91_407_122;
const REGISTRATION_POLICY_LOCK_KEY = 1;
const MAX_TRANSACTION_RETRIES = 3;

export async function withEmailLockTransaction<T>(
  prisma: Pick<PrismaClient, '$transaction'>,
  normalizedEmail: string,
  operation: (transaction: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return withReadCommittedTransaction(prisma, async (transaction) => {
    await lockEmailForTransaction(transaction, normalizedEmail);
    return operation(transaction);
  });
}

export async function withRegistrationEmailLockTransaction<T>(
  prisma: Pick<PrismaClient, '$transaction'>,
  normalizedEmail: string,
  operation: (transaction: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return withReadCommittedTransaction(prisma, async (transaction) => {
    // Acquire locks in this order; mode changes take the exclusive policy lock.
    await lockRegistrationPolicySharedForTransaction(transaction);
    await lockEmailForTransaction(transaction, normalizedEmail);
    return operation(transaction);
  });
}

export async function withRegistrationPolicyLockTransaction<T>(
  prisma: Pick<PrismaClient, '$transaction'>,
  operation: (transaction: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return withReadCommittedTransaction(prisma, async (transaction) => {
    await lockRegistrationPolicyExclusiveForTransaction(transaction);
    return operation(transaction);
  });
}

async function withReadCommittedTransaction<T>(
  prisma: Pick<PrismaClient, '$transaction'>,
  operation: (transaction: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      // Read committed refreshes the snapshot after an advisory-lock wait.
      return await prisma.$transaction(operation, {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
      });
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

async function lockRegistrationPolicySharedForTransaction(
  transaction: Prisma.TransactionClient,
): Promise<void> {
  await transaction.$queryRaw(
    Prisma.sql`WITH lock_result AS MATERIALIZED (
      SELECT pg_advisory_xact_lock_shared(
        ${REGISTRATION_POLICY_LOCK_NAMESPACE}::integer,
        ${REGISTRATION_POLICY_LOCK_KEY}::integer
      ) AS acquired
    )
    SELECT 1::integer AS locked FROM lock_result`,
  );
}

async function lockRegistrationPolicyExclusiveForTransaction(
  transaction: Prisma.TransactionClient,
): Promise<void> {
  await transaction.$queryRaw(
    Prisma.sql`WITH lock_result AS MATERIALIZED (
      SELECT pg_advisory_xact_lock(
        ${REGISTRATION_POLICY_LOCK_NAMESPACE}::integer,
        ${REGISTRATION_POLICY_LOCK_KEY}::integer
      ) AS acquired
    )
    SELECT 1::integer AS locked FROM lock_result`,
  );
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
