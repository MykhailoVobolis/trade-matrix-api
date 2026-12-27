import { createServer, request as createHttpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { once } from 'node:events';
import {
  HttpException,
  PayloadTooLargeException,
  RequestTimeoutException,
} from '@nestjs/common';
import type { Request } from 'express';
import { rejectRegistryImportUpload } from './reject-registry-import-upload';

describe('rejectRegistryImportUpload', () => {
  const cases: [string, HttpException, number][] = [
    [
      '/size-limit',
      new PayloadTooLargeException('The total upload size is too large.'),
      413,
    ],
    [
      '/receive-timeout',
      new RequestTimeoutException('The upload took too long to receive.'),
      408,
    ],
  ];

  it.each(cases)(
    'sends the expected status before closing an incomplete request body (%s)',
    async (path, error, status) => {
      const server = createServer((request, response) => {
        Object.assign(request, { res: response });
        request.once('data', () =>
          rejectRegistryImportUpload(request as Request, error),
        );
      });
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const address = server.address() as AddressInfo;

      try {
        const response = await new Promise<import('node:http').IncomingMessage>(
          (resolve, reject) => {
            const clientRequest = createHttpRequest(
              {
                host: '127.0.0.1',
                port: address.port,
                path,
                method: 'POST',
                headers: { 'content-length': '1000000' },
              },
              resolve,
            );
            clientRequest.once('error', reject);
            clientRequest.write('over limit');
          },
        );
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        await once(response, 'end');

        expect(response.statusCode).toBe(status);
        expect(response.headers.connection).toBe('close');
        expect(Buffer.concat(chunks).toString()).toContain(error.message);
      } finally {
        await new Promise<void>((resolve, reject) => {
          server.close((closeError) => {
            if (closeError) reject(closeError);
            else resolve();
          });
        });
      }
    },
  );
});
