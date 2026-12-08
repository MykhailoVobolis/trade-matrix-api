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
    const allowedEmail = await this.repository.findAllowedEmailById(id);
    if (!allowedEmail) {
      throw new NotFoundException('Allowed email not found');
    }
    await this.repository.deleteAllowedEmail(id);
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
    email: string,
    emailVerified: boolean,
  ): Promise<UserRole> {
    if (!emailVerified) {
      throw new UnauthorizedException(
        'Email must be verified to access the platform',
      );
    }
    const role = this.resolveRole(email, emailVerified);
    if (role === 'ADMIN') {
      return role;
    }
    if ((await this.getRegistrationMode()) === 'OPEN') {
      return 'USER';
    }
    if (
      await this.repository.findAllowedEmailByEmail(this.normalizeEmail(email))
    ) {
      return 'USER';
    }
    throw new ForbiddenException({
      statusCode: 403,
      error: 'Forbidden',
      code: 'ACCESS_RESTRICTED',
      message: 'Access to the platform is restricted.',
    });
  }

  async validateAccessToken(userId: string, sessionId: string) {
    const identity = await this.repository.findAccessIdentity(
      userId,
      sessionId,
    );
    const session = identity?.sessions[0];
    if (
      !identity ||
      !session ||
      session.revokedAt ||
      session.expiresAt <= new Date()
    ) {
      throw new UnauthorizedException('Session is invalid or expired');
    }
    const role = await this.assertUserAccess(
      identity.email,
      identity.emailVerified,
    );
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
    if (
      !identity ||
      !session ||
      session.revokedAt ||
      session.expiresAt <= new Date()
    ) {
      throw new UnauthorizedException('Session is invalid or expired');
    }
    return {
      userId: identity.id,
      email: identity.email,
      sessionId: session.id,
      role: this.resolveRole(identity.email, identity.emailVerified),
    };
  }
}
