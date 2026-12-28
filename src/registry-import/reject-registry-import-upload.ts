import type { HttpException } from '@nestjs/common';
import type { Request } from 'express';

export function rejectRegistryImportUpload(
  request: Request,
  error: HttpException,
): void {
  const response = request.res;
  if (!response || response.headersSent || response.writableEnded) {
    request.destroy(error);
    return;
  }

  response.statusCode = error.getStatus();
  response.setHeader('Connection', 'close');
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.once('finish', () => {
    if (!request.destroyed) request.destroy();
  });

  const body = error.getResponse();
  response.end(
    JSON.stringify(
      typeof body === 'string'
        ? { statusCode: error.getStatus(), message: body }
        : body,
    ),
  );
}
