import { ApiProperty } from '@nestjs/swagger';
import { REGISTRY_IMPORT_COLUMN_SPECS } from '../constants/registry-import.constants';

const REGISTRY_IMPORT_MAPPING_FIELDS = REGISTRY_IMPORT_COLUMN_SPECS.map(
  ({ field }) => field,
);

export class RegistryImportMappingFieldDto {
  @ApiProperty({
    enum: REGISTRY_IMPORT_MAPPING_FIELDS,
    example: 'sellerTaxNumber',
  })
  field: string;

  @ApiProperty({ example: 'Податковий № (Продавець)' })
  label: string;

  @ApiProperty({ example: true })
  required: boolean;

  @ApiProperty({ enum: ['text', 'date', 'decimal'], example: 'text' })
  expectedType: 'text' | 'date' | 'decimal';
}

export class RegistryImportSourceColumnDto {
  @ApiProperty({ example: 0, minimum: 0 })
  sourceColumnIndex: number;

  @ApiProperty({ example: 'Column 1' })
  label: string;

  @ApiProperty({ example: 'Податковий № (Продавець)' })
  header: string;

  @ApiProperty({
    type: [String],
    maxItems: 5,
    description: 'Up to five preview values, each limited to 200 characters.',
  })
  sampleValues: string[];

  @ApiProperty({
    enum: ['blank', 'date', 'number', 'text'],
    isArray: true,
    maxItems: 5,
  })
  sampleCellKinds: ('blank' | 'date' | 'number' | 'text')[];
}

export class RegistryImportMappingAssignmentResponseDto {
  @ApiProperty({
    enum: REGISTRY_IMPORT_MAPPING_FIELDS,
    example: 'sellerTaxNumber',
  })
  field: string;

  @ApiProperty({ example: 0, minimum: 0 })
  sourceColumnIndex: number;

  @ApiProperty({
    enum: ['canonical', 'synonym', 'manual'],
    example: 'canonical',
  })
  matchType: 'canonical' | 'synonym' | 'manual';
}

export class RegistryImportCompatibilityWarningDto {
  @ApiProperty({ example: 0, minimum: 0 })
  sampleIndex: number;

  @ApiProperty({ enum: ['POTENTIAL_TYPE_MISMATCH'] })
  code: 'POTENTIAL_TYPE_MISMATCH';

  @ApiProperty({ enum: ['warning'] })
  severity: 'warning';

  @ApiProperty({
    example: 'Sample value may not match the expected decimal type.',
  })
  message: string;
}

export class RegistryImportCompatibilityFeedbackEntryDto {
  @ApiProperty({ enum: ['text', 'date', 'decimal'], example: 'decimal' })
  expectedType: 'text' | 'date' | 'decimal';

  @ApiProperty({ example: 0, minimum: 0 })
  sourceColumnIndex: number;

  @ApiProperty({
    enum: ['insufficient_sample', 'no_warning', 'warning'],
    example: 'warning',
  })
  assessment: 'insufficient_sample' | 'no_warning' | 'warning';

  @ApiProperty({ type: () => [RegistryImportCompatibilityWarningDto] })
  warnings: RegistryImportCompatibilityWarningDto[];
}

export class RegistryImportCompatibilityFeedbackDto {
  @ApiProperty({ enum: ['preview'], example: 'preview' })
  scope: 'preview';

  @ApiProperty({ example: 5, minimum: 0, maximum: 5 })
  sampledRowCount: number;

  @ApiProperty({ type: () => [RegistryImportCompatibilityFeedbackEntryDto] })
  entries: RegistryImportCompatibilityFeedbackEntryDto[];
}

export class RegistryImportMappingDto {
  @ApiProperty()
  importId: string;

  @ApiProperty()
  revision: number;

  @ApiProperty({ example: '1' })
  dictionaryVersion: string;

  @ApiProperty({ type: String, nullable: true })
  sheetName: string | null;

  @ApiProperty({ type: () => [RegistryImportMappingFieldDto] })
  fields: Record<string, unknown>[];

  @ApiProperty({ type: () => [RegistryImportSourceColumnDto] })
  columns: Record<string, unknown>[];

  @ApiProperty({ type: () => [RegistryImportMappingAssignmentResponseDto] })
  assignments: Record<string, unknown>[];

  @ApiProperty({ type: [String] })
  reviewRequiredFields: string[];

  @ApiProperty({ type: [String] })
  unresolvedRequiredFields: string[];

  @ApiProperty({ type: [String] })
  reviewOptionalFields: string[];

  @ApiProperty({ type: [String] })
  unresolvedOptionalFields: string[];

  @ApiProperty({ type: [Number] })
  optionalCandidateSourceColumnIndices: number[];

  @ApiProperty({ type: () => RegistryImportCompatibilityFeedbackDto })
  compatibilityFeedback: Record<string, unknown>;

  @ApiProperty({ example: '2026-12-22T12:00:00.000Z', format: 'date-time' })
  mappingExpiresAt: Date;

  @ApiProperty({ example: '2026-12-22T11:00:00.000Z', format: 'date-time' })
  serverTime: Date;

  @ApiProperty({ example: 3600, minimum: 0 })
  remainingSeconds: number;
}
