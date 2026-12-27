import { generateSchema } from '@nestjs/swagger';
import { ConfirmRegistryImportMappingDto } from './confirm-registry-import-mapping.dto';
import { RegistryImportItemDto } from './registry-import-item.dto';
import {
  RegistryImportMappingAssignmentResponseDto,
  RegistryImportMappingDto,
  RegistryImportMappingFieldDto,
} from './registry-import-mapping.dto';

describe('Registry import OpenAPI schemas', () => {
  it('declares nullable response values with their primitive schema types', () => {
    const { schema } = generateSchema(RegistryImportItemDto);
    const properties = schema.properties ?? {};

    expect(properties.savedRowCount).toMatchObject({
      type: 'number',
      nullable: true,
    });
    expect(properties.duplicateRowCount).toMatchObject({
      type: 'number',
      nullable: true,
    });
    expect(properties.mappingExpiresAt).toMatchObject({
      type: 'string',
      format: 'date-time',
      nullable: true,
    });
    expect(properties.mappingRemainingSeconds).toMatchObject({
      type: 'number',
      nullable: true,
    });
    expect(properties.failureCode).toMatchObject({
      type: 'string',
      nullable: true,
    });
  });

  it('declares the nullable mapping sheet name as a required string value', () => {
    const { schema } = generateSchema(RegistryImportMappingDto);

    expect(schema.properties?.sheetName).toMatchObject({
      type: 'string',
      nullable: true,
    });
    expect(schema.required).toContain('sheetName');
  });

  it('publishes only the 13 Required mapping targets in OpenAPI', () => {
    const expectedFields = [
      'sellerTaxNumber',
      'sellerName',
      'buyerRegionCode',
      'buyerTaxNumber',
      'buyerName',
      'invoiceDate',
      'itemDescription',
      'uktzedCode',
      'unitName',
      'quantity',
      'unitPriceActual',
      'supplyAmountWithoutVat',
      'vatAmount',
    ];
    const fieldSchema = generateSchema(RegistryImportMappingFieldDto).schema;
    const assignmentSchema = generateSchema(
      RegistryImportMappingAssignmentResponseDto,
    ).schema;
    const confirmationSchema = generateSchema(
      ConfirmRegistryImportMappingDto,
    ).schema;

    expect(fieldSchema.properties?.field).toMatchObject({
      enum: expectedFields,
    });
    expect(assignmentSchema.properties?.field).toMatchObject({
      enum: expectedFields,
    });
    expect(confirmationSchema.properties?.assignments).toMatchObject({
      maxItems: 13,
    });
  });
});
