import { ApiProperty } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';

export enum RegistrationModeDtoValue {
  RESTRICTED = 'RESTRICTED',
  OPEN = 'OPEN',
}

export class UpdateRegistrationModeDto {
  @ApiProperty({ enum: RegistrationModeDtoValue })
  @IsEnum(RegistrationModeDtoValue)
  mode: RegistrationModeDtoValue;
}
