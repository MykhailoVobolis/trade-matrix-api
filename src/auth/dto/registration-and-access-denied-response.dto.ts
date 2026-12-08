import { ApiProperty } from '@nestjs/swagger';

export class RegistrationAndAccessDeniedResponseDto {
  @ApiProperty({ example: 403 })
  statusCode: number;

  @ApiProperty({ example: 'Forbidden' })
  error: string;

  @ApiProperty({
    example: 'REGISTRATION_RESTRICTED',
    enum: ['REGISTRATION_RESTRICTED', 'ACCOUNT_BLOCKED', 'ACCESS_EXPIRED'],
  })
  code: string;

  @ApiProperty({
    example:
      'Registration is restricted. Contact the administrator to request access.',
  })
  message: string;
}
