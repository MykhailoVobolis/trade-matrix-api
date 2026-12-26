import {
  HttpException,
  HttpStatus,
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { defer, finalize, type Observable } from 'rxjs';

@Injectable()
export class RegistryImportUploadAdmissionInterceptor implements NestInterceptor {
  private static occupied = false;

  intercept(
    _context: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    if (RegistryImportUploadAdmissionInterceptor.occupied) {
      throw new HttpException(
        'Another registry upload is currently being received. Try again shortly.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    RegistryImportUploadAdmissionInterceptor.occupied = true;
    return defer(() => next.handle()).pipe(
      finalize(() => {
        RegistryImportUploadAdmissionInterceptor.occupied = false;
      }),
    );
  }
}
