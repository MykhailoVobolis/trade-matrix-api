import { createHash } from 'crypto';
import { PayloadTooLargeException } from '@nestjs/common';
import type { Request } from 'express';
import type { StorageEngine } from 'multer';
import {
  REGISTRY_IMPORT_MAX_FILE_SIZE_BYTES,
  REGISTRY_IMPORT_MAX_TOTAL_SIZE_BYTES,
} from './constants/registry-import.constants';
import { rejectRegistryImportUpload } from './reject-registry-import-upload';

type RequestUploadState = {
  receivedBytes: number;
  totalExceeded: boolean;
  failure: PayloadTooLargeException | null;
};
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
      state = { receivedBytes: 0, totalExceeded: false, failure: null };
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
      if (state.totalExceeded) {
        canBuffer = false;
        hashable = false;
        chunks.length = 0;
        finishWithError(
          state.failure ?? new Error('The multipart request was aborted.'),
        );
        return;
      }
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
        state.failure = new PayloadTooLargeException(
          `The total upload size must not exceed ${REGISTRY_IMPORT_MAX_TOTAL_SIZE_BYTES} bytes.`,
        );
        canBuffer = false;
        chunks.length = 0;
        finishWithError(state.failure);
        rejectRegistryImportUpload(request, state.failure);
        return;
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
