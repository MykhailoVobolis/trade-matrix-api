import { Inject, Injectable } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { withRegistrationEmailLockTransaction } from '../prisma/transaction.util';

export type CreateAuthUserInput = {
  email: string;
  firstName: string;
  lastName: string;
  passwordHash: string;
  emailVerificationCodeHash: string;
  emailVerificationCodeExpiresAt: Date;
  emailVerificationAttemptCount: number;
  emailVerificationLastAttemptAt: null;
};

export type UpdatePendingAuthUserInput = CreateAuthUserInput;

export type CreateGoogleAuthUserInput = {
  email: string;
  googleId: string;
  authProvider: 'google';
  emailVerified: boolean;
  firstName: string;
  lastName: string;
  avatarUrl?: string;
};

export type UpdateEmailVerificationCodeInput = {
  emailVerificationCodeHash: string;
  emailVerificationCodeExpiresAt: Date;
  emailVerificationAttemptCount: number;
  emailVerificationLastAttemptAt: null;
};

export type LinkGoogleAuthUserInput = {
  googleId: string;
  emailVerified: boolean;
};

export type CreatePasswordResetInput = {
  userId: string;
  codeHash: string;
  expiresAt: Date;
};

export type CreateTwoFactorChallengeInput = {
  id: string;
  userId: string;
  method: 'email' | 'totp';
  codeHash: string;
  expiresAt: Date;
};

export type CreateAuthSessionInput = {
  id: string;
  userId: string;
  refreshTokenHash: string;
  userAgent?: string;
  deviceName?: string;
  ipAddress?: string;
  location?: string | null;
  lastUsedAt: Date;
  expiresAt: Date;
};

type AssertUserAccessInTransaction = (
  transaction: Prisma.TransactionClient,
  now: Date,
) => Promise<void>;

const existingUserLookupSelect = {
  id: true,
  email: true,
  emailVerified: true,
} satisfies Prisma.UserSelect;

export type ExistingUserLookup = Prisma.UserGetPayload<{
  select: typeof existingUserLookupSelect;
}>;

const passwordResetUserLookupSelect = {
  id: true,
  email: true,
} satisfies Prisma.UserSelect;

const authUserSelect = {
  id: true,
  email: true,
  googleId: true,
  authProvider: true,
  isTwoFactorEnabled: true,
  twoFactorMethod: true,
  isTotpEnabled: true,
  totpSecret: true,
  firstName: true,
  lastName: true,
  avatarUrl: true,
  avatarPublicId: true,
  passwordHash: true,
  emailVerified: true,
  emailVerificationCodeHash: true,
  emailVerificationCodeExpiresAt: true,
  emailVerificationAttemptCount: true,
  emailVerificationLastAttemptAt: true,
} satisfies Prisma.UserSelect;

export type AuthUserRecord = Prisma.UserGetPayload<{
  select: typeof authUserSelect;
}>;

const authUserProfileSelect = {
  id: true,
  email: true,
  emailVerified: true,
  firstName: true,
  lastName: true,
  avatarUrl: true,
} satisfies Prisma.UserSelect;

export type AuthUserProfileRecord = Prisma.UserGetPayload<{
  select: typeof authUserProfileSelect;
}>;

const twoFactorSettingsSelect = {
  isTwoFactorEnabled: true,
  twoFactorMethod: true,
  isTotpEnabled: true,
} satisfies Prisma.UserSelect;

export type TwoFactorSettingsRecord = Prisma.UserGetPayload<{
  select: typeof twoFactorSettingsSelect;
}>;

const totpSetupSelect = {
  id: true,
  email: true,
  isTotpEnabled: true,
  totpSecret: true,
} satisfies Prisma.UserSelect;

export type TotpSetupRecord = Prisma.UserGetPayload<{
  select: typeof totpSetupSelect;
}>;

const authSessionListSelect = {
  id: true,
  userId: true,
  deviceName: true,
  location: true,
  lastUsedAt: true,
  expiresAt: true,
  revokedAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.SessionSelect;

export type AuthSessionListRecord = Prisma.SessionGetPayload<{
  select: typeof authSessionListSelect;
}>;

const authSessionSelect = {
  id: true,
  userId: true,
  refreshTokenHash: true,
  userAgent: true,
  deviceName: true,
  ipAddress: true,
  expiresAt: true,
  revokedAt: true,
} satisfies Prisma.SessionSelect;

export type AuthSessionRecord = Prisma.SessionGetPayload<{
  select: typeof authSessionSelect;
}>;

const twoFactorChallengeSelect = {
  id: true,
  userId: true,
  method: true,
  codeHash: true,
  attemptCount: true,
  lastAttemptAt: true,
  expiresAt: true,
  consumedAt: true,
  user: {
    select: {
      email: true,
      emailVerified: true,
      totpSecret: true,
    },
  },
} satisfies Prisma.TwoFactorChallengeSelect;

export type TwoFactorChallengeRecord = Prisma.TwoFactorChallengeGetPayload<{
  select: typeof twoFactorChallengeSelect;
}>;

const passwordResetSelect = {
  id: true,
  userId: true,
  codeHash: true,
  attemptCount: true,
  lastAttemptAt: true,
  expiresAt: true,
  verifiedAt: true,
  consumedAt: true,
  user: {
    select: {
      email: true,
    },
  },
} satisfies Prisma.PasswordResetSelect;

export type PasswordResetRecord = Prisma.PasswordResetGetPayload<{
  select: typeof passwordResetSelect;
}>;

type AuthPrismaClient = Pick<
  PrismaClient,
  '$transaction' | 'user' | 'session' | 'passwordReset' | 'twoFactorChallenge'
>;

@Injectable()
export class AuthRepository {
  constructor(
    @Inject(PrismaClient) private readonly prisma: AuthPrismaClient,
  ) {}

  withRegistrationEmailTransaction<T>(
    normalizedEmail: string,
    operation: (transaction: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return withRegistrationEmailLockTransaction(
      this.prisma,
      normalizedEmail,
      operation,
    );
  }

  findExistingUserByEmail(email: string): Promise<ExistingUserLookup | null> {
    return this.prisma.user.findUnique({
      where: { email },
      select: existingUserLookupSelect,
    });
  }

  findPasswordResetUserByEmail(email: string) {
    return this.prisma.user.findUnique({
      where: { email },
      select: passwordResetUserLookupSelect,
    });
  }

  findAuthUserByEmail(
    email: string,
    transaction?: Prisma.TransactionClient,
  ): Promise<AuthUserRecord | null> {
    return (transaction ?? this.prisma).user.findUnique({
      where: { email },
      select: authUserSelect,
    });
  }

  findAuthUserByGoogleId(
    googleId: string,
    transaction?: Prisma.TransactionClient,
  ): Promise<AuthUserRecord | null> {
    return (transaction ?? this.prisma).user.findUnique({
      where: { googleId },
      select: authUserSelect,
    });
  }

  createAuthUser(
    data: CreateAuthUserInput,
    transaction?: Prisma.TransactionClient,
  ): Promise<AuthUserRecord> {
    return (transaction ?? this.prisma).user.create({
      data,
      select: authUserSelect,
    });
  }

  createGoogleAuthUser(
    data: CreateGoogleAuthUserInput,
    transaction?: Prisma.TransactionClient,
  ): Promise<AuthUserRecord> {
    return (transaction ?? this.prisma).user.create({
      data,
      select: authUserSelect,
    });
  }

  async findAuthUserProfileById(
    userId: string,
  ): Promise<AuthUserProfileRecord | null> {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: authUserProfileSelect,
    });
  }

  findTwoFactorSettingsByUserId(
    userId: string,
  ): Promise<TwoFactorSettingsRecord | null> {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: twoFactorSettingsSelect,
    });
  }

  findTotpSetupByUserId(userId: string): Promise<TotpSetupRecord | null> {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: totpSetupSelect,
    });
  }

  updatePendingAuthUser(
    userId: string,
    data: UpdatePendingAuthUserInput,
    transaction?: Prisma.TransactionClient,
  ): Promise<AuthUserRecord> {
    return (transaction ?? this.prisma).user.update({
      where: { id: userId },
      data,
      select: authUserSelect,
    });
  }

  markEmailAsVerified(
    userId: string,
    transaction?: Prisma.TransactionClient,
  ): Promise<AuthUserRecord> {
    return (transaction ?? this.prisma).user.update({
      where: { id: userId },
      data: {
        emailVerified: true,
        emailVerificationCodeHash: null,
        emailVerificationCodeExpiresAt: null,
        emailVerificationAttemptCount: 0,
        emailVerificationLastAttemptAt: null,
      },
      select: authUserSelect,
    });
  }

  updateEmailVerificationCode(
    userId: string,
    data: UpdateEmailVerificationCodeInput,
    transaction?: Prisma.TransactionClient,
  ): Promise<AuthUserRecord> {
    return (transaction ?? this.prisma).user.update({
      where: { id: userId },
      data,
      select: authUserSelect,
    });
  }

  async updateUserPassword(
    userId: string,
    passwordHash: string,
  ): Promise<void> {
    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash },
    });
  }

  linkGoogleAuthUser(
    userId: string,
    data: LinkGoogleAuthUserInput,
    transaction?: Prisma.TransactionClient,
  ): Promise<AuthUserRecord> {
    return (transaction ?? this.prisma).user.update({
      where: { id: userId },
      data,
      select: authUserSelect,
    });
  }

  updateTwoFactorMethod(
    userId: string,
    method: 'email' | 'totp',
  ): Promise<TwoFactorSettingsRecord> {
    return this.prisma.user.update({
      where: { id: userId },
      data: {
        twoFactorMethod: method,
      },
      select: twoFactorSettingsSelect,
    });
  }

  saveTotpSecret(userId: string, totpSecret: string): Promise<TotpSetupRecord> {
    return this.prisma.user.update({
      where: { id: userId },
      data: {
        totpSecret,
        isTotpEnabled: false,
      },
      select: totpSetupSelect,
    });
  }

  enableTotp(userId: string): Promise<TotpSetupRecord> {
    return this.prisma.user.update({
      where: { id: userId },
      data: {
        isTotpEnabled: true,
      },
      select: totpSetupSelect,
    });
  }

  createAuthSession(
    data: CreateAuthSessionInput,
    assertUserAccess: AssertUserAccessInTransaction,
    twoFactorChallengeId?: string,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (transaction) => {
      await this.lockUserForAuthentication(transaction, data.userId);
      const now = new Date();
      await assertUserAccess(transaction, now);

      if (twoFactorChallengeId) {
        const consumedChallenge =
          await transaction.twoFactorChallenge.updateMany({
            where: {
              id: twoFactorChallengeId,
              userId: data.userId,
              consumedAt: null,
              expiresAt: { gt: now },
            },
            data: { consumedAt: now },
          });

        if (consumedChallenge.count !== 1) {
          return false;
        }
      }

      await transaction.session.create({ data });
      return true;
    });
  }

  findActiveSessionsByUserId(userId: string): Promise<AuthSessionListRecord[]> {
    return this.prisma.session.findMany({
      where: {
        userId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { lastUsedAt: 'desc' },
      select: authSessionListSelect,
    });
  }

  findAuthSessionById(sessionId: string): Promise<AuthSessionRecord | null> {
    return this.prisma.session.findUnique({
      where: { id: sessionId },
      select: authSessionSelect,
    });
  }

  async rotateAuthSession(
    sessionId: string,
    userId: string,
    currentRefreshTokenHash: string,
    refreshTokenHash: string,
    expiresAt: Date,
    assertUserAccess: AssertUserAccessInTransaction,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (transaction) => {
      await this.lockUserForAuthentication(transaction, userId);
      const now = new Date();
      await assertUserAccess(transaction, now);

      const updated = await transaction.session.updateMany({
        where: {
          id: sessionId,
          userId,
          refreshTokenHash: currentRefreshTokenHash,
          revokedAt: null,
          expiresAt: { gt: now },
        },
        data: {
          refreshTokenHash,
          lastUsedAt: now,
          expiresAt,
        },
      });

      return updated.count === 1;
    });
  }

  async deleteSessionById(sessionId: string): Promise<void> {
    await this.prisma.session.delete({
      where: { id: sessionId },
    });
  }

  deleteSessionsByUserId(userId: string): Promise<Prisma.BatchPayload> {
    return this.prisma.session.deleteMany({
      where: { userId },
    });
  }

  deleteOtherSessionsByUserId(
    userId: string,
    currentSessionId: string,
  ): Promise<Prisma.BatchPayload> {
    return this.prisma.session.deleteMany({
      where: {
        userId,
        id: {
          not: currentSessionId,
        },
      },
    });
  }

  async createPasswordReset(data: CreatePasswordResetInput): Promise<void> {
    await this.prisma.passwordReset.create({ data });
  }

  async replaceTwoFactorChallenge(
    data: CreateTwoFactorChallengeInput,
    assertUserAccess: AssertUserAccessInTransaction,
    expectedChallengeId?: string,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (transaction) => {
      await this.lockUserForAuthentication(transaction, data.userId);
      const now = new Date();
      await assertUserAccess(transaction, now);

      if (expectedChallengeId) {
        const consumedExpectedChallenge =
          await transaction.twoFactorChallenge.updateMany({
            where: {
              id: expectedChallengeId,
              userId: data.userId,
              method: data.method,
              consumedAt: null,
              expiresAt: { gt: now },
            },
            data: { consumedAt: now },
          });

        if (consumedExpectedChallenge.count !== 1) {
          return false;
        }
      }

      await transaction.twoFactorChallenge.updateMany({
        where: {
          userId: data.userId,
          method: data.method,
          consumedAt: null,
        },
        data: { consumedAt: now },
      });

      await transaction.twoFactorChallenge.create({ data });
      return true;
    });
  }

  findTwoFactorChallengeById(
    challengeId: string,
  ): Promise<TwoFactorChallengeRecord | null> {
    return this.prisma.twoFactorChallenge.findUnique({
      where: { id: challengeId },
      select: twoFactorChallengeSelect,
    });
  }

  async registerFailedTwoFactorAttempt(
    challengeId: string,
    shouldConsume: boolean,
  ): Promise<number> {
    const challenge = await this.prisma.twoFactorChallenge.update({
      where: { id: challengeId },
      data: {
        attemptCount: { increment: 1 },
        lastAttemptAt: new Date(),
        consumedAt: shouldConsume ? new Date() : undefined,
      },
      select: { attemptCount: true },
    });

    return challenge.attemptCount;
  }

  async registerFailedEmailVerificationAttempt(
    userId: string,
    shouldConsume: boolean,
  ): Promise<number> {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        emailVerificationAttemptCount: { increment: 1 },
        emailVerificationLastAttemptAt: new Date(),
        ...(shouldConsume
          ? {
              emailVerificationCodeHash: null,
              emailVerificationCodeExpiresAt: null,
            }
          : {}),
      },
      select: { emailVerificationAttemptCount: true },
    });

    return user.emailVerificationAttemptCount;
  }

  consumeActivePasswordResetsByUserId(
    userId: string,
  ): Promise<Prisma.BatchPayload> {
    return this.prisma.passwordReset.updateMany({
      where: {
        userId,
        consumedAt: null,
      },
      data: { consumedAt: new Date() },
    });
  }

  findLatestActivePasswordResetByEmail(
    email: string,
  ): Promise<PasswordResetRecord | null> {
    return this.prisma.passwordReset.findFirst({
      where: {
        consumedAt: null,
        user: { email },
      },
      orderBy: {
        createdAt: 'desc',
      },
      select: passwordResetSelect,
    });
  }

  findPasswordResetById(resetId: string): Promise<PasswordResetRecord | null> {
    return this.prisma.passwordReset.findUnique({
      where: { id: resetId },
      select: passwordResetSelect,
    });
  }

  async markPasswordResetVerified(resetId: string): Promise<void> {
    await this.prisma.passwordReset.update({
      where: { id: resetId },
      data: { verifiedAt: new Date() },
    });
  }

  async consumePasswordReset(resetId: string): Promise<void> {
    await this.prisma.passwordReset.update({
      where: { id: resetId },
      data: { consumedAt: new Date() },
    });
  }

  async registerFailedPasswordResetAttempt(
    resetId: string,
    shouldConsume: boolean,
  ): Promise<number> {
    const reset = await this.prisma.passwordReset.update({
      where: { id: resetId },
      data: {
        attemptCount: { increment: 1 },
        lastAttemptAt: new Date(),
        consumedAt: shouldConsume ? new Date() : undefined,
      },
      select: { attemptCount: true },
    });

    return reset.attemptCount;
  }

  private async lockUserForAuthentication(
    transaction: Prisma.TransactionClient,
    userId: string,
  ): Promise<void> {
    await transaction.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE
    `;
  }
}
