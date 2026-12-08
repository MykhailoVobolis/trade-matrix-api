import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDefined,
  IsEnum,
  IsInt,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';

export enum AccessTermUnit {
  DAYS = 'DAYS',
  MONTHS = 'MONTHS',
  UNLIMITED = 'UNLIMITED',
}

export class UpdateAccessTermDto {
  @ApiProperty({ enum: AccessTermUnit, example: AccessTermUnit.DAYS })
  @IsEnum(AccessTermUnit)
  unit: AccessTermUnit;

  @ApiPropertyOptional({ type: Number, minimum: 1, example: 14 })
  @ValidateIf(
    (dto: UpdateAccessTermDto) => dto.unit !== AccessTermUnit.UNLIMITED,
  )
  @IsDefined()
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  value?: unknown;
}
