import { ApiProperty } from '@nestjs/swagger';

export class AllowedEmailAccessTermResponseDto {
  @ApiProperty({ enum: ['PENDING', 'APPLIED'], example: 'PENDING' })
  state: 'PENDING' | 'APPLIED';

  @ApiProperty({ enum: ['UNLIMITED', 'DAYS', 'MONTHS'], example: 'DAYS' })
  unit: 'UNLIMITED' | 'DAYS' | 'MONTHS';

  @ApiProperty({ type: Number, example: 14, nullable: true })
  value: number | null;

  @ApiProperty({
    type: Date,
    example: '2026-12-08T18:30:00.000Z',
    nullable: true,
  })
  appliedAt: Date | null;
}

export class AllowedEmailUserResponseDto {
  @ApiProperty({ example: 'clx123abc0000xyz987' })
  id: string;

  @ApiProperty({ example: true })
  emailVerified: boolean;

  @ApiProperty({
    type: Date,
    example: '2027-01-08T18:30:00.000Z',
    nullable: true,
  })
  accessExpiresAt: Date | null;

  @ApiProperty({ type: Date, example: null, nullable: true })
  blockedAt: Date | null;

  @ApiProperty({
    enum: ['BLOCKED', 'EXPIRED', 'ACTIVE', 'UNLIMITED'],
    example: 'ACTIVE',
  })
  accessStatus: 'BLOCKED' | 'EXPIRED' | 'ACTIVE' | 'UNLIMITED';
}

export class AllowedEmailResponseDto {
  @ApiProperty({ example: 'clx123abc0000xyz987' })
  id: string;

  @ApiProperty({ example: 'user@example.com' })
  email: string;

  @ApiProperty({ example: '2026-12-08T18:30:00.000Z' })
  createdAt: Date;

  @ApiProperty({ type: AllowedEmailAccessTermResponseDto })
  accessTerm: AllowedEmailAccessTermResponseDto;

  @ApiProperty({
    type: AllowedEmailUserResponseDto,
    nullable: true,
  })
  user: AllowedEmailUserResponseDto | null;
}
