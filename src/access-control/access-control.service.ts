import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { AccessControlRepository } from './access-control.repository';
import { UserRole } from '../auth/types/user-role.type';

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

    return { items, total, page, limit };
  }

  async addAllowedEmail(email: string) {
    try {
      return await this.repository.createAllowedEmail(
        this.normalizeEmail(email),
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

  async removeAllowedEmail(id: string) {
    const result = await this.repository.deleteAllowedEmail(id);
    if (result.count === 0) {
      throw new NotFoundException('Allowed email not found');
    }
    return { message: 'Allowed email removed successfully.' };
  }

  async isEmailAllowed(email: string): Promise<boolean> {
    const normalizedEmail = this.normalizeEmail(email);
    if (normalizedEmail === this.getAdminEmail()) {
      return true;
    }
    if ((await this.getRegistrationMode()) === 'OPEN') {
      return true;
    }
    return Boolean(
      await this.repository.findAllowedEmailByEmail(normalizedEmail),
    );
  }

  resolveRole(email: string, emailVerified: boolean): UserRole {
    return emailVerified && this.normalizeEmail(email) === this.getAdminEmail()
      ? 'ADMIN'
      : 'USER';
  }

  async assertRegistrationAllowed(email: string): Promise<void> {
    if (await this.isEmailAllowed(email)) {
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
