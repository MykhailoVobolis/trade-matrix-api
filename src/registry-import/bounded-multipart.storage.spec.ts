import { Readable } from 'node:stream';
import type { Request } from 'express';
import { BoundedMultipartStorage } from './bounded-multipart.storage';

jest.mock('./constants/registry-import.constants', () => ({
  REGISTRY_IMPORT_MAX_FILE_SIZE_BYTES: 8,
  REGISTRY_IMPORT_MAX_TOTAL_SIZE_BYTES: 12,
}));

describe('BoundedMultipartStorage', () => {
  const storage = new BoundedMultipartStorage();

  const processFile = (
    request: Request,
    chunks: Buffer[],
  ): Promise<Partial<Express.Multer.File> & Record<string, unknown>> =>
    new Promise((resolve, reject) => {
      const file = {
        stream: Readable.from(chunks),
      } as Express.Multer.File;
      storage._handleFile(request, file, (error, info) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(info as Partial<Express.Multer.File> & Record<string, unknown>);
      });
    });

  it('drains an oversized file and reports its size without retaining its bytes', async () => {
    const info = await processFile({} as Request, [Buffer.alloc(9, 1)]);

    expect(info.size).toBe(9);
    expect(info.exceedsFileLimit).toBe(true);
    expect(info.buffer).toBeUndefined();
    expect(info.contentHash).toEqual(expect.any(String));
  });

  it('keeps a valid sibling file after an oversized file when the request total is within limit', async () => {
    const request = {} as Request;
    const oversized = await processFile(request, [Buffer.alloc(9, 1)]);
    const validSibling = await processFile(request, [Buffer.alloc(3, 2)]);

    expect(oversized.exceedsFileLimit).toBe(true);
    expect(validSibling.exceedsFileLimit).toBe(false);
    expect(validSibling.buffer).toEqual(Buffer.alloc(3, 2));
    expect(validSibling.contentHash).toEqual(expect.any(String));
  });

  it('aborts the request immediately when the aggregate byte limit is exceeded', async () => {
    const destroyRequest = jest.fn();
    const request = { destroy: destroyRequest } as unknown as Request;
    const first = await processFile(request, [Buffer.alloc(7, 1)]);
    await expect(
      processFile(request, [Buffer.alloc(6, 2)]),
    ).rejects.toMatchObject({ status: 413 });

    expect(first.buffer).toEqual(Buffer.alloc(7, 1));
    expect(destroyRequest).toHaveBeenCalledWith(
      expect.objectContaining({ status: 413 }),
    );
  });
});
