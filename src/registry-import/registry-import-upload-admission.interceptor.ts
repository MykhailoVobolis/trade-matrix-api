import {
  HttpException,
  HttpStatus,
  Injectable,
  RequestTimeoutException,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { defer, finalize, type Observable } from 'rxjs';
import { type Request } from 'express';
import { REGISTRY_IMPORT_UPLOAD_RECEIVE_TIMEOUT_MS } from './constants/registry-import.constants';
import { rejectRegistryImportUpload } from './reject-registry-import-upload';

@Injectable()
export class RegistryImportUploadAdmissionInterceptor implements NestInterceptor {
  private static occupied = false;

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (RegistryImportUploadAdmissionInterceptor.occupied) {
      throw new HttpException(
        'Another registry upload is currently being received. Try again shortly.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    RegistryImportUploadAdmissionInterceptor.occupied = true;
    let receiveTimeout: NodeJS.Timeout | undefined;
    return defer(() => {
      const request = context.switchToHttp().getRequest<Request>();
      receiveTimeout = setTimeout(() => {
        if (!request.destroyed && !request.readableEnded) {
          rejectRegistryImportUpload(
            request,
            new RequestTimeoutException(
              'The registry upload request took too long to receive.',
            ),
          );
        }
      }, REGISTRY_IMPORT_UPLOAD_RECEIVE_TIMEOUT_MS);
      receiveTimeout.unref();
      return next.handle();
    }).pipe(
      finalize(() => {
        if (receiveTimeout) clearTimeout(receiveTimeout);
        RegistryImportUploadAdmissionInterceptor.occupied = false;
      }),
    );
  }
}
