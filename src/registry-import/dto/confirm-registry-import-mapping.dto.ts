import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';
import { REGISTRY_IMPORT_COLUMN_SPECS } from '../constants/registry-import.constants';

const REGISTRY_IMPORT_MAPPING_FIELDS = REGISTRY_IMPORT_COLUMN_SPECS.map(
  ({ field }) => field,
);

export class RegistryImportMappingAssignmentDto {
  @ApiProperty({
    enum: REGISTRY_IMPORT_MAPPING_FIELDS,
    example: 'sellerTaxNumber',
    description: 'Required system field to receive the source value.',
  })
  @IsString()
  field: string;

  @ApiProperty({
    example: 0,
    minimum: 0,
    description:
      'Zero-based index of a source column shown by GET /:id/mapping.',
  })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  sourceColumnIndex: number;
}

export class ConfirmRegistryImportMappingDto {
  @ApiProperty({
    example: 1,
    minimum: 0,
    description: 'Mapping revision returned by GET /:id/mapping.',
  })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  revision: number;

  @ApiProperty({
    type: () => [RegistryImportMappingAssignmentDto],
    maxItems: 13,
    description:
      'Assignments for all Required fields. Extra source columns may be left unassigned.',
  })
  @IsArray()
  @ArrayMaxSize(13)
  @ValidateNested({ each: true })
  @Type(() => RegistryImportMappingAssignmentDto)
  assignments: RegistryImportMappingAssignmentDto[];
}
