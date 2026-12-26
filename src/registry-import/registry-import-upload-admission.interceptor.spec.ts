import {
  HttpException,
  HttpStatus,
  type CallHandler,
  type ExecutionContext,
} from '@nestjs/common';
import { Subject, lastValueFrom, of, throwError } from 'rxjs';
import { RegistryImportUploadAdmissionInterceptor } from './registry-import-upload-admission.interceptor';

describe('RegistryImportUploadAdmissionInterceptor', () => {
  it('shares admission state across interceptor instances and releases after handling completes', async () => {
    const context = {} as ExecutionContext;
    const routeInterceptor = new RegistryImportUploadAdmissionInterceptor();
    const separateProviderInterceptor =
      new RegistryImportUploadAdmissionInterceptor();
    const downstream = new Subject<void>();
    const subscription = routeInterceptor
      .intercept(context, { handle: () => downstream } as CallHandler)
      .subscribe();

    expect(() =>
      separateProviderInterceptor.intercept(context, {
        handle: () => of(undefined),
      }),
    ).toThrow(
      new HttpException(
        'Another registry upload is currently being received. Try again shortly.',
        HttpStatus.SERVICE_UNAVAILABLE,
      ),
    );
    downstream.complete();
    await lastValueFrom(
      separateProviderInterceptor.intercept(context, {
        handle: () => of(undefined),
      }),
    );

    subscription.unsubscribe();
  });

  it('releases the admission slot when multipart handling errors', () => {
    const context = {} as ExecutionContext;
    const routeInterceptor = new RegistryImportUploadAdmissionInterceptor();
    const separateProviderInterceptor =
      new RegistryImportUploadAdmissionInterceptor();
    const errors: unknown[] = [];

    routeInterceptor
      .intercept(context, {
        handle: () => throwError(() => new Error('multipart failed')),
      } as CallHandler)
      .subscribe({ error: (error: unknown) => errors.push(error) });

    expect(errors).toHaveLength(1);
    expect(() =>
      separateProviderInterceptor.intercept(context, {
        handle: () => of(undefined),
      }),
    ).not.toThrow();
  });
});
