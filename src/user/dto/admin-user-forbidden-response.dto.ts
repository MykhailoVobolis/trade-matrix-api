import { ApiProperty } from '@nestjs/swagger';

export class AdminUserForbiddenResponseDto {
  @ApiProperty({ example: 403 })
  statusCode: number;

  @ApiProperty({ example: 'Forbidden' })
  error: string;

  @ApiProperty({
    example: 'ADMIN_REQUIRED',
    enum: [
      'ACCOUNT_BLOCKED',
      'ACCESS_EXPIRED',
      'ADMIN_REQUIRED',
      'ADMIN_ACCOUNT_PROTECTED',
    ],
  })
  code: string;

  @ApiProperty({
    example: 'Administrator access is required.',
    description:
      'Describes a blocked or expired administrator session, a missing administrator role, or a protected administrator account.',
  })
  message: string;
}
