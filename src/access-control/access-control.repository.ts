import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  AccessTermInput,
  AccessTermUnit,
} from '../user/types/access-term.type';
import {
  withEmailLockTransaction,
  withRegistrationPolicyLockTransaction,
} from '../prisma/transaction.util';
import { PrismaService } from '../prisma/prisma.service';

const allowedEmailAdminSelect = {
  id: true,
  email: true,
  createdAt: true,
  accessTermUnit: true,
  accessTermValue: true,
  accessTermAppliedAt: true,
  user: {
    select: {
      id: true,
      emailVerified: true,
      accessExpiresAt: true,
      blockedAt: true,
    },
  },
} satisfies Prisma.AllowedEmailSelect;

export type AllowedEmailAdminRecord = Prisma.AllowedEmailGetPayload<{
  select: typeof allowedEmailAdminSelect;
}>;

type EmailTransaction = Prisma.TransactionClient;
type AllowedEmailRecord = Prisma.AllowedEmailGetPayload<object>;

@Injectable()
export class AccessControlRepository {
  constructor(private readonly prisma: PrismaService) {}

  findRegistrationPolicy(transaction?: EmailTransaction) {
    return (transaction ?? this.prisma).registrationPolicy.findUnique({
      where: { id: 'default' },
    });
  }

  setRegistrationMode(mode: 'RESTRICTED' | 'OPEN') {
    return withRegistrationPolicyLockTransaction(this.prisma, (transaction) =>
      transaction.registrationPolicy.upsert({
        where: { id: 'default' },
        create: { id: 'default', mode },
        update: { mode },
      }),
    );
  }

  listAllowedEmails(
    skip: number,
    take: number,
  ): Promise<AllowedEmailAdminRecord[]> {
    return this.prisma.allowedEmail.findMany({
      skip,
      take,
      orderBy: { email: 'asc' },
      select: allowedEmailAdminSelect,
    });
  }

  countAllowedEmails() {
    return this.prisma.allowedEmail.count();
  }

  withEmailTransaction<T>(
    normalizedEmail: string,
    operation: (transaction: EmailTransaction) => Promise<T>,
  ): Promise<T> {
    return withEmailLockTransaction(this.prisma, normalizedEmail, operation);
  }

  async withAllowedEmailTransaction<T>(
    id: string,
    operation: (
      transaction: EmailTransaction,
      record: AllowedEmailRecord,
    ) => Promise<T>,
  ): Promise<T | null> {
    const existing = await this.prisma.allowedEmail.findUnique({
      where: { id },
    });
    if (!existing) {
      return null;
    }

    return this.withEmailTransaction(existing.email, async (transaction) => {
      const record = await transaction.allowedEmail.findUnique({
        where: { id },
      });
      return record ? operation(transaction, record) : null;
    });
  }

  findAllowedEmailByEmail(
    email: string,
    transaction?: EmailTransaction,
  ): Promise<AllowedEmailRecord | null> {
    return (transaction ?? this.prisma).allowedEmail.findUnique({
      where: { email },
    });
  }

  findUserByEmail(email: string, transaction?: EmailTransaction) {
    return (transaction ?? this.prisma).user.findUnique({
      where: { email },
      select: {
        id: true,
        emailVerified: true,
        accessExpiresAt: true,
        blockedAt: true,
      },
    });
  }

  createAllowedEmail(
    email: string,
    accessTerm: AccessTermInput,
    options: {
      explicit: boolean;
      appliedAt: Date | null;
      userId: string | null;
    },
    transaction: EmailTransaction,
  ) {
    return transaction.allowedEmail.create({
      data: {
        email,
        accessTermUnit: accessTerm.unit,
        accessTermValue:
          accessTerm.unit === AccessTermUnit.UNLIMITED
            ? null
            : BigInt(accessTerm.value),
        accessTermExplicit: options.explicit,
        accessTermAppliedAt: options.appliedAt,
        userId: options.userId,
      },
      select: allowedEmailAdminSelect,
    });
  }

  updateAllowedEmailAccessTerm(
    id: string,
    accessTerm: AccessTermInput,
    options: { appliedAt: Date | null; userId: string | null },
    transaction: EmailTransaction,
  ) {
    return transaction.allowedEmail.update({
      where: { id },
      data: {
        accessTermUnit: accessTerm.unit,
        accessTermValue:
          accessTerm.unit === AccessTermUnit.UNLIMITED
            ? null
            : BigInt(accessTerm.value),
        accessTermExplicit: true,
        accessTermAppliedAt: options.appliedAt,
        userId: options.userId,
      },
      select: allowedEmailAdminSelect,
    });
  }

  linkUserToAllowedEmail(
    id: string,
    userId: string,
    transaction: EmailTransaction,
  ) {
    return transaction.allowedEmail.update({
      where: { id },
      data: { userId },
    });
  }

  markAllowedEmailTermApplied(
    id: string,
    userId: string,
    appliedAt: Date,
    transaction: EmailTransaction,
  ) {
    return transaction.allowedEmail.updateMany({
      where: { id, accessTermAppliedAt: null },
      data: { userId, accessTermAppliedAt: appliedAt },
    });
  }

  updateUserAccessExpiresAt(
    userId: string,
    accessExpiresAt: Date | null,
    transaction: EmailTransaction,
  ) {
    return transaction.user.update({
      where: { id: userId },
      data: { accessExpiresAt },
    });
  }

  deleteAllowedEmail(id: string, transaction: EmailTransaction) {
    return transaction.allowedEmail.deleteMany({ where: { id } });
  }

  findAccessIdentity(userId: string, sessionId: string) {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        emailVerified: true,
        accessExpiresAt: true,
        blockedAt: true,
        sessions: {
          where: { id: sessionId },
          select: { id: true, expiresAt: true, revokedAt: true },
          take: 1,
        },
      },
    });
  }

  findSessionIdentity(userId: string, sessionId: string) {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        emailVerified: true,
        accessExpiresAt: true,
        blockedAt: true,
        sessions: {
          where: { id: sessionId },
          select: { id: true, expiresAt: true, revokedAt: true },
          take: 1,
        },
      },
    });
  }

  findUserAccessById(userId: string, transaction?: Prisma.TransactionClient) {
    return (transaction ?? this.prisma).user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        emailVerified: true,
        accessExpiresAt: true,
        blockedAt: true,
      },
    });
  }
}
