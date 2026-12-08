import { ApiProperty } from '@nestjs/swagger';

export class RegistrationRestrictedResponseDto {
  @ApiProperty({ example: 403 })
  statusCode: number;

  @ApiProperty({ example: 'Forbidden' })
  error: string;

  @ApiProperty({ example: 'REGISTRATION_RESTRICTED' })
  code: string;

  @ApiProperty({
    example:
      'Registration is restricted. Contact the administrator to request access.',
  })
  message: string;
}
