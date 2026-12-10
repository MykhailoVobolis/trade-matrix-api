import { ApiProperty } from '@nestjs/swagger';
import { RegistrationModeDtoValue } from './update-registration-mode.dto';

export class RegistrationPolicyResponseDto {
  @ApiProperty({ enum: RegistrationModeDtoValue, example: 'RESTRICTED' })
  mode: RegistrationModeDtoValue;

  @ApiProperty({ example: '2026-12-08T18:30:00.000Z', nullable: true })
  updatedAt: Date | null;
}
