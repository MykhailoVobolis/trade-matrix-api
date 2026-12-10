import { ApiProperty } from '@nestjs/swagger';

export class AdminAccountProtectedResponseDto {
  @ApiProperty({ example: 403 })
  statusCode: number;

  @ApiProperty({ example: 'Forbidden' })
  error: string;

  @ApiProperty({
    example: 'ADMIN_ACCOUNT_PROTECTED',
    enum: ['ADMIN_ACCOUNT_PROTECTED'],
  })
  code: 'ADMIN_ACCOUNT_PROTECTED';

  @ApiProperty({
    example: 'The administrator account cannot be assigned an access term.',
  })
  message: string;
}
