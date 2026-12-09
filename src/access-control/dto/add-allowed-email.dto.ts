import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsEmail, IsObject, ValidateIf, ValidateNested } from 'class-validator';
import { AccessTermInputDto } from './access-term-input.dto';

export class AddAllowedEmailDto {
  @ApiProperty({ example: 'user@example.com' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  email: string;

  @ApiPropertyOptional({ type: AccessTermInputDto })
  @ValidateIf((dto: AddAllowedEmailDto) => dto.accessTerm !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => AccessTermInputDto)
  accessTerm?: AccessTermInputDto;
}
