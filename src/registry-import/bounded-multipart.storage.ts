import { createHash } from 'crypto';
import type { Request } from 'express';
import type { StorageEngine } from 'multer';
import {
  REGISTRY_IMPORT_MAX_FILE_SIZE_BYTES,
  REGISTRY_IMPORT_MAX_TOTAL_SIZE_BYTES,
} from './constants/registry-import.constants';

type RequestUploadState = { receivedBytes: number; totalExceeded: boolean };
type StoredUploadFile = Omit<Express.Multer.File, 'buffer'> & {
  buffer?: Buffer;
  contentHash: string;
  exceedsFileLimit: boolean;
};

const requestStates = new WeakMap<Request, RequestUploadState>();

export class BoundedMultipartStorage implements StorageEngine {
  _handleFile(
    request: Request,
    file: Express.Multer.File,
    callback: (error?: Error | null, info?: Partial<StoredUploadFile>) => void,
  ): void {
    let state = requestStates.get(request);
    if (!state) {
      state = { receivedBytes: 0, totalExceeded: false };
      requestStates.set(request, state);
    }

    const hash = createHash('sha256');
    const chunks: Buffer[] = [];
    let size = 0;
    let canBuffer = true;
    let exceedsFileLimit = false;
    let hashable = true;
    let finished = false;

    const finishWithError = (error: Error) => {
      if (finished) return;
      finished = true;
      callback(error);
    };

    file.stream.on('data', (chunk: Buffer | string) => {
      const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += data.length;
      state.receivedBytes += data.length;

      if (size > REGISTRY_IMPORT_MAX_FILE_SIZE_BYTES) {
        exceedsFileLimit = true;
        canBuffer = false;
        chunks.length = 0;
      }
      if (state.receivedBytes > REGISTRY_IMPORT_MAX_TOTAL_SIZE_BYTES) {
        state.totalExceeded = true;
        canBuffer = false;
        chunks.length = 0;
      }
      if (state.totalExceeded || exceedsFileLimit) {
        hashable = false;
      } else {
        hash.update(data);
        chunks.push(data);
      }
    });

    file.stream.on('error', finishWithError);
    file.stream.on('close', () => {
      if (!finished)
        finishWithError(new Error('The multipart file stream closed early.'));
    });
    file.stream.on('end', () => {
      if (finished) return;
      finished = true;
      if (exceedsFileLimit) hash.update(`:oversized:${size}`);
      callback(null, {
        buffer: canBuffer ? Buffer.concat(chunks) : undefined,
        size,
        contentHash: hashable || exceedsFileLimit ? hash.digest('hex') : '',
        exceedsFileLimit,
      });
    });
  }

  _removeFile(
    _request: Request,
    file: Express.Multer.File,
    callback: (error: Error | null) => void,
  ): void {
    file.buffer = Buffer.alloc(0);
    callback(null);
  }
}
