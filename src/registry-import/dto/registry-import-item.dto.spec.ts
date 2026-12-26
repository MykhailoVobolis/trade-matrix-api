import { generateSchema } from '@nestjs/swagger';
import { RegistryImportItemDto } from './registry-import-item.dto';
import { RegistryImportMappingDto } from './registry-import-mapping.dto';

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
});
