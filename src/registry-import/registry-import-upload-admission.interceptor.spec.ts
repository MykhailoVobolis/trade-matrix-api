import {
  HttpException,
  HttpStatus,
  type CallHandler,
  type ExecutionContext,
} from '@nestjs/common';
import { Subject, lastValueFrom, of, throwError } from 'rxjs';
import { REGISTRY_IMPORT_UPLOAD_RECEIVE_TIMEOUT_MS } from './constants/registry-import.constants';
import { RegistryImportUploadAdmissionInterceptor } from './registry-import-upload-admission.interceptor';

describe('RegistryImportUploadAdmissionInterceptor', () => {
  const makeContext = (
    request = {
      destroyed: false,
      readableEnded: false,
      destroy: jest.fn(),
    },
  ) =>
    ({
      switchToHttp: () => ({ getRequest: () => request }),
    }) as unknown as ExecutionContext;

  it('shares admission state across interceptor instances and releases after handling completes', async () => {
    const context = makeContext();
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

  it('releases the admission slot when multipart handling errors', async () => {
    const context = makeContext();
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
    await lastValueFrom(
      separateProviderInterceptor.intercept(context, {
        handle: () => of(undefined),
      }),
    );
  });

  it('destroys an upload whose multipart body is not received before the deadline', () => {
    jest.useFakeTimers();
    const request = {
      destroyed: false,
      readableEnded: false,
      destroy: jest.fn(),
    };
    const context = makeContext(request);
    const interceptor = new RegistryImportUploadAdmissionInterceptor();
    const subscription = interceptor
      .intercept(context, { handle: () => new Subject<void>() } as CallHandler)
      .subscribe();

    jest.advanceTimersByTime(REGISTRY_IMPORT_UPLOAD_RECEIVE_TIMEOUT_MS);

    expect(request.destroy).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'RequestTimeoutException' }),
    );
    subscription.unsubscribe();
    jest.useRealTimers();
  });
});
