import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AccessControlService } from '../access-control/access-control.service';
import { MessageResponseDto } from '../auth/dto/message-response.dto';
import { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { PrismaService } from '../prisma/prisma.service';
import { AdminUserAccessResponseDto } from './dto/admin-user-access-response.dto';
import { ListAdminUsersQueryDto } from './dto/list-admin-users-query.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import {
  AccessTermUnit,
  UpdateAccessTermDto,
} from './dto/update-access-term.dto';
import { UserRepository } from './user.repository';
import { UploadedAvatarFile } from './types/uploaded-avatar-file.type';
import type { UserAccessStatus } from './types/user-access-status.type';

@Injectable()
export class UserService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cloudinaryService: CloudinaryService,
    private readonly accessControlService: AccessControlService,
    private readonly userRepository: UserRepository,
  ) {}

  async listAdminUsers(currentUserId: string) {
    const users = await this.prisma.user.findMany({
      where: {
        id: {
          not: currentUserId,
        },
        NOT: {
          email: {
            equals: this.accessControlService.getAdminEmail(),
            mode: 'insensitive',
          },
          emailVerified: true,
        },
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        emailVerified: true,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });
    return users.map(({ emailVerified, ...user }) => ({
      ...user,
      role: this.accessControlService.resolveRole(user.email, emailVerified),
    }));
  }

  async listAdminUsersPage(query: ListAdminUsersQueryDto) {
    const now = new Date();
    const { items, total } = await this.userRepository.listAdminUsers(
      this.accessControlService.getAdminEmail(),
      (query.page - 1) * query.limit,
      query.limit,
      now,
      query.search,
    );

    return {
      items: items.map((user) => ({
        id: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        role: this.accessControlService.resolveRole(
          user.email,
          user.emailVerified,
        ),
        emailVerified: user.emailVerified,
        accessExpiresAt: user.accessExpiresAt,
        blockedAt: user.blockedAt,
        accessStatus: this.getAccessStatus(
          user.accessExpiresAt,
          user.blockedAt,
          now,
        ),
        sessions: user.sessions.map((session) => ({
          id: session.id,
          device: session.deviceName ?? 'Unknown device',
          location: session.location,
          createdAt: session.createdAt,
          updatedAt: session.lastUsedAt ?? session.createdAt,
          isActive: true,
        })),
      })),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async updateUserAccessTerm(
    userId: string,
    dto: UpdateAccessTermDto,
  ): Promise<AdminUserAccessResponseDto> {
    const target = await this.getAdminUserTarget(userId);
    this.assertUserCanBeManaged(target);

    const accessExpiresAt =
      dto.unit === AccessTermUnit.UNLIMITED
        ? this.assertUnlimitedTermHasNoValue(dto)
        : this.calculateAccessExpiry(dto);
    const updatedUser = await this.userRepository.updateAccessExpiresAt(
      userId,
      accessExpiresAt,
    );

    return this.toAdminUserAccessResponse(updatedUser, new Date());
  }

  async blockUser(userId: string): Promise<AdminUserAccessResponseDto> {
    const target = await this.getAdminUserTarget(userId);
    this.assertUserCanBeManaged(target);

    const blockedAt = new Date();
    const updatedUser = await this.userRepository.setBlockedAt(
      userId,
      blockedAt,
    );

    return this.toAdminUserAccessResponse(updatedUser, blockedAt);
  }

  async unblockUser(userId: string): Promise<AdminUserAccessResponseDto> {
    const target = await this.getAdminUserTarget(userId);
    this.assertUserCanBeManaged(target);

    const updatedUser = await this.userRepository.setBlockedAt(userId, null);

    return this.toAdminUserAccessResponse(updatedUser, new Date());
  }

  async findUserById(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
    });

    if (!user) {
      throw new NotFoundException(`User with id "${id}" not found`);
    }

    return user;
  }

  async updateProfile(
    user: AuthenticatedUser,
    dto: UpdateProfileDto,
    avatarFile?: UploadedAvatarFile,
  ) {
    const currentUser = await this.findUserById(user.userId);
    const { removeAvatar, ...profileData } = dto;
    const data: Record<string, unknown> = {
      ...profileData,
    };

    if (removeAvatar && avatarFile) {
      throw new BadRequestException(
        'avatar cannot be uploaded and removed in the same request',
      );
    }

    if (removeAvatar) {
      if (currentUser.avatarPublicId) {
        await this.cloudinaryService.deleteImage(currentUser.avatarPublicId);
      }

      data.avatarUrl = null;
      data.avatarPublicId = null;
    } else if (avatarFile) {
      const uploadedAvatar = await this.cloudinaryService.uploadAvatar(
        avatarFile.buffer,
        avatarFile.mimetype,
        user.userId,
      );

      if (currentUser.avatarPublicId) {
        await this.cloudinaryService.deleteImage(currentUser.avatarPublicId);
      }

      data.avatarUrl = uploadedAvatar.url;
      data.avatarPublicId = uploadedAvatar.publicId;
    }

    const updatedUser = await this.prisma.user.update({
      where: { id: user.userId },
      data,
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        emailVerified: true,
        avatarUrl: true,
      },
    });
    const { emailVerified, ...profile } = updatedUser;
    return {
      ...profile,
      role: this.accessControlService.resolveRole(profile.email, emailVerified),
    };
  }

  async deleteCurrentAccount(
    user: AuthenticatedUser,
  ): Promise<MessageResponseDto> {
    const currentUser = await this.findUserById(user.userId);

    if (currentUser.avatarPublicId) {
      await this.cloudinaryService.deleteImage(currentUser.avatarPublicId);
    }

    await this.prisma.user.delete({
      where: { id: user.userId },
    });

    return {
      message: 'Account deleted successfully.',
    };
  }

  private async getAdminUserTarget(userId: string) {
    const target = await this.userRepository.findAdminUserById(userId);

    if (!target) {
      throw new NotFoundException('User not found');
    }

    return target;
  }

  private assertUserCanBeManaged(target: {
    email: string;
    emailVerified: boolean;
  }): void {
    if (
      target.emailVerified &&
      this.accessControlService.resolveRole(target.email, true) === 'ADMIN'
    ) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        code: 'ADMIN_ACCOUNT_PROTECTED',
        message: 'The administrator account cannot be restricted.',
      });
    }
  }

  private assertUnlimitedTermHasNoValue(dto: UpdateAccessTermDto): null {
    if (dto.value !== undefined) {
      throw new BadRequestException(
        'The value field is not allowed for an unlimited access term',
      );
    }

    return null;
  }

  private calculateAccessExpiry(dto: UpdateAccessTermDto): Date {
    const value = dto.value;
    if (
      typeof value !== 'number' ||
      !Number.isSafeInteger(value) ||
      value < 1
    ) {
      throw new BadRequestException(
        'The access term value must be a positive safe integer',
      );
    }

    const now = new Date();
    let expiresAt: Date;

    if (dto.unit === AccessTermUnit.DAYS) {
      expiresAt = new Date(now.getTime() + value * 24 * 60 * 60 * 1000);
    } else {
      const targetMonth = now.getUTCMonth() + value;
      const targetYear = now.getUTCFullYear() + Math.floor(targetMonth / 12);
      const normalizedMonth = targetMonth % 12;
      const lastDayOfTargetMonth = new Date(
        Date.UTC(targetYear, normalizedMonth + 1, 0),
      ).getUTCDate();

      expiresAt = new Date(now);
      expiresAt.setUTCDate(1);
      expiresAt.setUTCFullYear(targetYear);
      expiresAt.setUTCMonth(normalizedMonth);
      expiresAt.setUTCDate(Math.min(now.getUTCDate(), lastDayOfTargetMonth));
    }

    if (!Number.isFinite(expiresAt.getTime())) {
      throw new BadRequestException('The requested access term is too large');
    }

    return expiresAt;
  }

  private getAccessStatus(
    accessExpiresAt: Date | null,
    blockedAt: Date | null,
    now: Date,
  ): UserAccessStatus {
    if (blockedAt) {
      return 'BLOCKED';
    }
    if (accessExpiresAt && now.getTime() >= accessExpiresAt.getTime()) {
      return 'EXPIRED';
    }
    return accessExpiresAt ? 'ACTIVE' : 'UNLIMITED';
  }

  private toAdminUserAccessResponse(
    user: {
      id: string;
      accessExpiresAt: Date | null;
      blockedAt: Date | null;
    },
    now: Date,
  ): AdminUserAccessResponseDto {
    return {
      ...user,
      accessStatus: this.getAccessStatus(
        user.accessExpiresAt,
        user.blockedAt,
        now,
      ),
    };
  }
}
