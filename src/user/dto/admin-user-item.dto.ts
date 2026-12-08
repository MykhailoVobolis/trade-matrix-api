import { ApiProperty } from '@nestjs/swagger';
import type { UserRole } from '../../auth/types/user-role.type';
import type { UserAccessStatus } from '../types/user-access-status.type';
import { AdminUserSessionDto } from './admin-user-session.dto';

export class AdminUserItemDto {
  @ApiProperty({ example: 'clx123abc0000xyz987' })
  id: string;

  @ApiProperty({ example: 'Jane' })
  firstName: string;

  @ApiProperty({ example: 'Doe' })
  lastName: string;

  @ApiProperty({ example: 'user@example.com' })
  email: string;

  @ApiProperty({ example: 'USER', enum: ['ADMIN', 'USER'] })
  role: UserRole;

  @ApiProperty({ example: true })
  emailVerified: boolean;

  @ApiProperty({
    type: Date,
    example: '2027-01-08T12:00:00.000Z',
    nullable: true,
  })
  accessExpiresAt: Date | null;

  @ApiProperty({ type: Date, example: null, nullable: true })
  blockedAt: Date | null;

  @ApiProperty({
    example: 'ACTIVE',
    enum: ['BLOCKED', 'EXPIRED', 'ACTIVE', 'UNLIMITED'],
  })
  accessStatus: UserAccessStatus;

  @ApiProperty({ type: [AdminUserSessionDto] })
  sessions: AdminUserSessionDto[];
}
