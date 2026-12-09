import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { UserRole } from '../auth/types/user-role.type';
import {
  calculateAccessExpiresAt,
  getUserAccessStatus,
} from '../user/access-term.util';
import {
  AccessTermInput,
  AccessTermUnit,
} from '../user/types/access-term.type';
import {
  AccessControlRepository,
  AllowedEmailAdminRecord,
} from './access-control.repository';

export type RegistrationMode = 'RESTRICTED' | 'OPEN';

type UserAccessIdentity = {
  id: string;
  email: string;
  emailVerified: boolean;
  accessExpiresAt: Date | null;
  blockedAt: Date | null;
};

@Injectable()
export class AccessControlService {
  constructor(
    private readonly repository: AccessControlRepository,
    private readonly configService: ConfigService,
  ) {}

  normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
  }

  getAdminEmail(): string {
    return this.normalizeEmail(
      this.configService.getOrThrow<string>('ADMIN_EMAIL'),
    );
  }

  async getRegistrationMode(): Promise<RegistrationMode> {
    const policy = await this.repository.findRegistrationPolicy();
    return policy?.mode ?? 'RESTRICTED';
  }

  async getRegistrationPolicy() {
    const policy = await this.repository.findRegistrationPolicy();
    return {
      mode: policy?.mode ?? 'RESTRICTED',
      updatedAt: policy?.updatedAt ?? null,
    };
  }

  async updateRegistrationMode(mode: RegistrationMode) {
    const policy = await this.repository.setRegistrationMode(mode);
    return { mode: policy.mode, updatedAt: policy.updatedAt };
  }

  async listAllowedEmails(page: number, limit: number) {
    const [items, total] = await Promise.all([
      this.repository.listAllowedEmails((page - 1) * limit, limit),
      this.repository.countAllowedEmails(),
    ]);

    return {
      items: items.map((item) => this.toAllowedEmailResponse(item)),
      total,
      page,
      limit,
    };
  }

  async addAllowedEmail(email: string, accessTerm?: AccessTermInput) {
    const normalizedEmail = this.normalizeEmail(email);
    if (accessTerm && normalizedEmail === this.getAdminEmail()) {
      this.throwAdminAccountProtected();
    }

    const isExplicitTerm = accessTerm !== undefined;
    const term = accessTerm ?? { unit: AccessTermUnit.UNLIMITED };
    this.calculateAccessExpiry(term, new Date());
    try {
      return await this.repository.withEmailTransaction(
        normalizedEmail,
        async (transaction) => {
          const user = await this.repository.findUserByEmail(
            normalizedEmail,
            transaction,
          );
          const now = new Date();
          const isVerified = Boolean(user?.emailVerified);

          if (user && isVerified && accessTerm) {
            await this.repository.updateUserAccessExpiresAt(
              user.id,
              this.calculateAccessExpiry(term, now),
              transaction,
            );
          }

          const record = await this.repository.createAllowedEmail(
            normalizedEmail,
            term,
            {
              explicit: isExplicitTerm,
              appliedAt: isVerified ? now : null,
              userId: user?.id ?? null,
            },
            transaction,
          );
          return this.toAllowedEmailResponse(record);
        },
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Email is already allowed');
      }
      throw error;
    }
  }

  async updateAllowedEmailAccessTerm(id: string, accessTerm: AccessTermInput) {
    const result = await this.repository.withAllowedEmailTransaction(
      id,
      async (transaction, existing) => {
        if (this.normalizeEmail(existing.email) === this.getAdminEmail()) {
          this.throwAdminAccountProtected();
        }

        const now = new Date();
        const user = await this.repository.findUserByEmail(
          existing.email,
          transaction,
        );
        const verifiedUser = user?.emailVerified ? user : null;
        const accessExpiresAt = this.calculateAccessExpiry(accessTerm, now);

        if (verifiedUser) {
          await this.repository.updateUserAccessExpiresAt(
            verifiedUser.id,
            accessExpiresAt,
            transaction,
          );
        }

        const record = await this.repository.updateAllowedEmailAccessTerm(
          id,
          accessTerm,
          {
            appliedAt: verifiedUser ? now : null,
            userId: user?.id ?? null,
          },
          transaction,
        );
        return this.toAllowedEmailResponse(record);
      },
    );

    if (!result) {
      throw new NotFoundException('Allowed email not found');
    }
    return result;
  }

  async removeAllowedEmail(id: string) {
    const result = await this.repository.withAllowedEmailTransaction(
      id,
      async (transaction) =>
        this.repository.deleteAllowedEmail(id, transaction),
    );
    if (!result || result.count === 0) {
      throw new NotFoundException('Allowed email not found');
    }
    return { message: 'Allowed email removed successfully.' };
  }

  async isEmailAllowed(
    email: string,
    transaction?: Prisma.TransactionClient,
  ): Promise<boolean> {
    const normalizedEmail = this.normalizeEmail(email);
    if (normalizedEmail === this.getAdminEmail()) {
      return true;
    }
    if (transaction) {
      const policy = await this.repository.findRegistrationPolicy(transaction);
      if ((policy?.mode ?? 'RESTRICTED') === 'OPEN') {
        return true;
      }
    } else if ((await this.getRegistrationMode()) === 'OPEN') {
      return true;
    }
    return Boolean(
      await this.repository.findAllowedEmailByEmail(
        normalizedEmail,
        transaction,
      ),
    );
  }

  resolveRole(email: string, emailVerified: boolean): UserRole {
    return emailVerified && this.normalizeEmail(email) === this.getAdminEmail()
      ? 'ADMIN'
      : 'USER';
  }

  async assertRegistrationAllowed(
    email: string,
    transaction?: Prisma.TransactionClient,
  ): Promise<void> {
    if (await this.isEmailAllowed(email, transaction)) {
      return;
    }
    throw new ForbiddenException({
      statusCode: 403,
      error: 'Forbidden',
      code: 'REGISTRATION_RESTRICTED',
      message:
        'Registration is restricted. Contact the administrator to request access.',
    });
  }

  async applyPendingAccessTerm(
    email: string,
    userId: string,
    transaction: Prisma.TransactionClient,
    now = new Date(),
  ): Promise<void> {
    const normalizedEmail = this.normalizeEmail(email);
    const allowedEmail = await this.repository.findAllowedEmailByEmail(
      normalizedEmail,
      transaction,
    );
    if (!allowedEmail) {
      return;
    }

    if (allowedEmail.accessTermAppliedAt) {
      if (!allowedEmail.userId) {
        await this.repository.linkUserToAllowedEmail(
          allowedEmail.id,
          userId,
          transaction,
        );
      }
      return;
    }

    const accessTerm: AccessTermInput =
      allowedEmail.accessTermUnit === 'UNLIMITED'
        ? { unit: AccessTermUnit.UNLIMITED }
        : {
            unit: allowedEmail.accessTermUnit as
              AccessTermUnit.DAYS | AccessTermUnit.MONTHS,
            value: Number(allowedEmail.accessTermValue),
          };
    const isAdmin = normalizedEmail === this.getAdminEmail();
    if (!isAdmin && allowedEmail.accessTermExplicit) {
      await this.repository.updateUserAccessExpiresAt(
        userId,
        this.calculateAccessExpiry(accessTerm, now),
        transaction,
      );
    }
    const marked = await this.repository.markAllowedEmailTermApplied(
      allowedEmail.id,
      userId,
      now,
      transaction,
    );
    if (marked.count !== 1) {
      throw new ConflictException('Allowed email access term changed');
    }
  }

  async assertUserAccess(
    userId: string,
    transaction?: Prisma.TransactionClient,
    now = new Date(),
  ): Promise<UserRole> {
    const identity = await this.repository.findUserAccessById(
      userId,
      transaction,
    );
    if (!identity) {
      throw new UnauthorizedException('User account is invalid');
    }

    return this.assertAccountStatus(identity, now);
  }

  private calculateAccessExpiry(accessTerm: AccessTermInput, now: Date) {
    const value =
      accessTerm.unit === AccessTermUnit.UNLIMITED
        ? undefined
        : accessTerm.value;
    return calculateAccessExpiresAt(accessTerm.unit, value, now);
  }

  private toAllowedEmailResponse(record: AllowedEmailAdminRecord) {
    const now = new Date();
    return {
      id: record.id,
      email: record.email,
      createdAt: record.createdAt,
      accessTerm: {
        state: record.accessTermAppliedAt ? 'APPLIED' : 'PENDING',
        unit: record.accessTermUnit,
        value:
          record.accessTermValue === null
            ? null
            : Number(record.accessTermValue),
        appliedAt: record.accessTermAppliedAt,
      },
      user: record.user
        ? {
            id: record.user.id,
            emailVerified: record.user.emailVerified,
            accessExpiresAt: record.user.accessExpiresAt,
            blockedAt: record.user.blockedAt,
            accessStatus: getUserAccessStatus(
              record.user.accessExpiresAt,
              record.user.blockedAt,
              now,
            ),
          }
        : null,
    };
  }

  private throwAdminAccountProtected(): never {
    throw new ForbiddenException({
      statusCode: 403,
      error: 'Forbidden',
      code: 'ADMIN_ACCOUNT_PROTECTED',
      message: 'The administrator account cannot be assigned an access term.',
    });
  }

  private assertAccountStatus(
    identity: UserAccessIdentity,
    now = new Date(),
  ): UserRole {
    const role = this.resolveRole(identity.email, identity.emailVerified);
    if (role === 'ADMIN') {
      return role;
    }
    if (identity.blockedAt) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        code: 'ACCOUNT_BLOCKED',
        message: 'Your account is blocked. Contact the administrator.',
      });
    }
    if (
      identity.accessExpiresAt &&
      now.getTime() >= identity.accessExpiresAt.getTime()
    ) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        code: 'ACCESS_EXPIRED',
        message:
          'Your access has expired. Contact the administrator to renew access.',
      });
    }
    if (!identity.emailVerified) {
      throw new UnauthorizedException(
        'Email must be verified to access the platform',
      );
    }
    return role;
  }

  async validateAccessToken(userId: string, sessionId: string) {
    const identity = await this.repository.findAccessIdentity(
      userId,
      sessionId,
    );
    if (!identity) {
      throw new UnauthorizedException('Session is invalid or expired');
    }
    const role = this.assertAccountStatus(identity);
    const session = identity.sessions[0];
    if (!session || session.revokedAt || session.expiresAt <= new Date()) {
      throw new UnauthorizedException('Session is invalid or expired');
    }
    return {
      userId: identity.id,
      email: identity.email,
      sessionId: session.id,
      role,
    };
  }

  async validateSessionToken(userId: string, sessionId: string) {
    const identity = await this.repository.findSessionIdentity(
      userId,
      sessionId,
    );
    const session = identity?.sessions[0];
    if (!identity || !session) {
      throw new UnauthorizedException('Session is invalid or expired');
    }
    const role = this.resolveRole(identity.email, identity.emailVerified);
    const blockedUserCanLogout = role !== 'ADMIN' && identity.blockedAt;
    if (
      (session.revokedAt && !blockedUserCanLogout) ||
      session.expiresAt <= new Date()
    ) {
      throw new UnauthorizedException('Session is invalid or expired');
    }
    return {
      userId: identity.id,
      email: identity.email,
      sessionId: session.id,
      role,
    };
  }
}
