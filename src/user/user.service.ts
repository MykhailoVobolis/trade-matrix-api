import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AccessControlService } from '../access-control/access-control.service';
import { MessageResponseDto } from '../auth/dto/message-response.dto';
import { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { UploadedAvatarFile } from './types/uploaded-avatar-file.type';

@Injectable()
export class UserService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cloudinaryService: CloudinaryService,
    private readonly accessControlService: AccessControlService,
  ) {}

  async listAdminUsers(currentUserId: string) {
    const users = await this.prisma.user.findMany({
      where: {
        id: {
          not: currentUserId,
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
}
