import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RegistryImportStatus } from './registry-import-status.dto';

export enum RegistryImportFileType {
  XLSX = 'XLSX',
  CSV = 'CSV',
}

export class RegistryImportItemDto {
  @ApiProperty({ example: 'cm0registryimport123' })
  id: string;

  @ApiProperty({ example: '42794130-ПЗ.xlsx' })
  fileName: string;

  @ApiProperty({
    example: RegistryImportFileType.XLSX,
    enum: RegistryImportFileType,
  })
  fileType: RegistryImportFileType;

  @ApiProperty({
    example: 'completed',
    enum: RegistryImportStatus,
  })
  status: RegistryImportStatus;

  @ApiProperty({ example: 3145728 })
  sizeBytes: number;

  @ApiProperty({ example: 3.0 })
  sizeMb: number;

  @ApiProperty({ example: 3145728 })
  fileSizeBytes: number;

  @ApiProperty({ example: 3.0 })
  fileSizeMb: number;

  @ApiProperty({ example: 15432 })
  rowCount: number;

  @ApiProperty({
    type: Number,
    example: 123,
    nullable: true,
    description:
      'For completed imports, the number of parsed source rows not retained after deduplication; null otherwise.',
  })
  duplicateRowCount: number | null;

  @ApiProperty({
    type: Number,
    example: 15232,
    nullable: true,
    description:
      'For completed imports, the number of source rows retained in the database after deduplication; null otherwise.',
  })
  savedRowCount: number | null;

  @ApiProperty({
    type: String,
    example: 'This file has already been uploaded.',
    nullable: true,
  })
  errorMessage: string | null;

  @ApiProperty({ example: '2026-08-20T14:10:00.000Z' })
  createdAt: Date;

  @ApiProperty({
    type: Date,
    format: 'date-time',
    example: '2026-08-20T14:10:01.000Z',
    nullable: true,
  })
  startedAt: Date | null;

  @ApiProperty({
    type: Date,
    format: 'date-time',
    example: '2026-08-20T14:10:15.000Z',
    nullable: true,
  })
  finishedAt: Date | null;

  @ApiProperty({ example: 0 })
  mappingRevision: number;

  @ApiProperty({ example: false })
  requiresMapping: boolean;

  @ApiPropertyOptional({ type: [String] })
  reviewRequiredFields?: string[];

  @ApiPropertyOptional({ type: [String] })
  unresolvedRequiredFields?: string[];

  @ApiPropertyOptional({ type: [String] })
  reviewOptionalFields?: string[];

  @ApiPropertyOptional({ type: [String] })
  unresolvedOptionalFields?: string[];

  @ApiPropertyOptional({ type: [Number] })
  optionalCandidateSourceColumnIndices?: number[];

  @ApiProperty({
    type: Date,
    format: 'date-time',
    example: '2026-12-22T12:00:00.000Z',
    nullable: true,
  })
  mappingExpiresAt: Date | null;

  @ApiProperty({ type: Number, example: 3600, nullable: true })
  mappingRemainingSeconds: number | null;

  @ApiProperty({ type: String, example: 'MAPPING_EXPIRED', nullable: true })
  failureCode: string | null;
}
