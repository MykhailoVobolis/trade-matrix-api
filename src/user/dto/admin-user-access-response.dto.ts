import { ApiProperty } from '@nestjs/swagger';
import type { UserAccessStatus } from '../types/user-access-status.type';

export class AdminUserAccessResponseDto {
  @ApiProperty({ example: 'clx123abc0000xyz987' })
  id: string;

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
}
