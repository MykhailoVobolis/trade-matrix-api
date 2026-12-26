export type UploadedRegistryImportFile = Pick<
  Express.Multer.File,
  'originalname'
> & {
  buffer?: Buffer;
  size: number;
  contentHash: string;
  exceedsFileLimit: boolean;
};
