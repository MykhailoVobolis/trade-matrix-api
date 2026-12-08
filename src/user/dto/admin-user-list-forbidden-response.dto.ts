import { ApiProperty } from '@nestjs/swagger';

export class AdminUserListForbiddenResponseDto {
  @ApiProperty({ example: 403 })
  statusCode: number;

  @ApiProperty({ example: 'Forbidden' })
  error: string;

  @ApiProperty({
    example: 'ADMIN_REQUIRED',
    enum: ['ACCOUNT_BLOCKED', 'ACCESS_EXPIRED', 'ADMIN_REQUIRED'],
  })
  code: string;

  @ApiProperty({
    example: 'Administrator access is required.',
    description:
      'Describes a blocked or expired account, or a missing administrator role.',
  })
  message: string;
}
