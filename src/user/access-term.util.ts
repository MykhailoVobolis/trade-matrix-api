import { BadRequestException } from '@nestjs/common';
import { AccessTermUnit } from './types/access-term.type';
import type { UserAccessStatus } from './types/user-access-status.type';

export function calculateAccessExpiresAt(
  unit: AccessTermUnit,
  value: unknown,
  now: Date,
): Date | null {
  if (unit === AccessTermUnit.UNLIMITED) {
    if (value !== undefined) {
      throw new BadRequestException(
        'The value field is not allowed for an unlimited access term',
      );
    }

    return null;
  }

  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    throw new BadRequestException(
      'The access term value must be a positive safe integer',
    );
  }

  let expiresAt: Date;
  if (unit === AccessTermUnit.DAYS) {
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

export function getUserAccessStatus(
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
