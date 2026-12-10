import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { withEmailLockTransaction } from '../prisma/transaction.util';
import { escapePostgresLikePattern } from './search.util';

@Injectable()
export class UserRepository {
  constructor(private readonly prisma: PrismaService) {}

  async listAdminUsers(
    adminEmail: string,
    skip: number,
    take: number,
    now: Date,
    search?: string,
  ) {
    const searchTerms =
      search
        ?.trim()
        .split(/\s+/)
        .filter(Boolean)
        .map(escapePostgresLikePattern) ?? [];
    const where: Prisma.UserWhereInput = {
      NOT: {
        email: {
          equals: escapePostgresLikePattern(adminEmail),
          mode: 'insensitive' as const,
        },
        emailVerified: true,
      },
      ...(searchTerms.length > 0
        ? {
            AND: searchTerms.map((term) => ({
              OR: [
                { email: { contains: term, mode: 'insensitive' as const } },
                { firstName: { contains: term, mode: 'insensitive' as const } },
                { lastName: { contains: term, mode: 'insensitive' as const } },
              ],
            })),
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        skip,
        take,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          emailVerified: true,
          accessExpiresAt: true,
          blockedAt: true,
          sessions: {
            where: {
              revokedAt: null,
              expiresAt: { gt: now },
            },
            orderBy: [{ lastUsedAt: 'desc' }, { createdAt: 'desc' }],
            select: {
              id: true,
              deviceName: true,
              location: true,
              createdAt: true,
              lastUsedAt: true,
            },
          },
        },
      }),
      this.prisma.user.count({ where }),
    ]);

    return { items, total };
  }

  findAdminUserById(userId: string) {
    return this.prisma.user.findUnique({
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

  updateAccessExpiresAt(userId: string, accessExpiresAt: Date | null) {
    return this.prisma.user.update({
      where: { id: userId },
      data: { accessExpiresAt },
      select: {
        id: true,
        accessExpiresAt: true,
        blockedAt: true,
      },
    });
  }

  async deleteUserByIdWithEmailLock(
    userId: string,
    normalizedEmail: string,
  ): Promise<void> {
    await withEmailLockTransaction(
      this.prisma,
      normalizedEmail,
      async (transaction) => {
        await transaction.user.delete({ where: { id: userId } });
      },
    );
  }

  setBlockedAt(userId: string, blockedAt: Date | null) {
    return this.prisma.$transaction(async (transaction) => {
      const user = await transaction.user.update({
        where: { id: userId },
        data: { blockedAt },
        select: {
          id: true,
          accessExpiresAt: true,
          blockedAt: true,
        },
      });

      if (blockedAt) {
        await transaction.session.updateMany({
          where: {
            userId,
            revokedAt: null,
            expiresAt: { gt: blockedAt },
          },
          data: { revokedAt: blockedAt },
        });

        await transaction.twoFactorChallenge.updateMany({
          where: {
            userId,
            consumedAt: null,
          },
          data: { consumedAt: blockedAt },
        });
      }

      return user;
    });
  }
}
