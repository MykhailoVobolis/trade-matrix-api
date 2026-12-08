import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AccessControlRepository {
  constructor(private readonly prisma: PrismaService) {}

  findRegistrationPolicy() {
    return this.prisma.registrationPolicy.findUnique({
      where: { id: 'default' },
    });
  }

  setRegistrationMode(mode: 'RESTRICTED' | 'OPEN') {
    return this.prisma.registrationPolicy.upsert({
      where: { id: 'default' },
      create: { id: 'default', mode },
      update: { mode },
    });
  }

  listAllowedEmails(skip: number, take: number) {
    return this.prisma.allowedEmail.findMany({
      skip,
      take,
      orderBy: { email: 'asc' },
    });
  }

  countAllowedEmails() {
    return this.prisma.allowedEmail.count();
  }

  createAllowedEmail(email: string) {
    return this.prisma.allowedEmail.create({ data: { email } });
  }

  deleteAllowedEmail(id: string) {
    return this.prisma.allowedEmail.deleteMany({ where: { id } });
  }

  findAllowedEmailByEmail(email: string) {
    return this.prisma.allowedEmail.findUnique({ where: { email } });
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
