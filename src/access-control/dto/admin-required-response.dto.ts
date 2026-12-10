import { ApiProperty } from '@nestjs/swagger';

export class AdminRequiredResponseDto {
  @ApiProperty({ example: 403 })
  statusCode: number;

  @ApiProperty({ example: 'Forbidden' })
  error: string;

  @ApiProperty({ example: 'ADMIN_REQUIRED', enum: ['ADMIN_REQUIRED'] })
  code: 'ADMIN_REQUIRED';

  @ApiProperty({ example: 'Administrator access is required.' })
  message: string;
}
