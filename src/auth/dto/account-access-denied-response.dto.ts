import { ApiProperty } from '@nestjs/swagger';

export class AccountAccessDeniedResponseDto {
  @ApiProperty({ example: 403 })
  statusCode: number;

  @ApiProperty({ example: 'Forbidden' })
  error: string;

  @ApiProperty({
    example: 'ACCESS_EXPIRED',
    enum: ['ACCOUNT_BLOCKED', 'ACCESS_EXPIRED'],
  })
  code: string;

  @ApiProperty({
    example:
      'Your access has expired. Contact the administrator to renew access.',
  })
  message: string;
}
