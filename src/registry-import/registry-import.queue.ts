export const REGISTRY_IMPORT_QUEUE_NAME = 'registry-imports';

export type RegistryImportJobData = {
  importId: string;
  userId: string;
  mappingRevision: number;
};
