import { DetailedError, Upload, type HttpStack } from 'tus-js-client';
import type { RequestAuthorization } from '@/features/auth/authSession';
import { hostUploadStack } from './hostUploadStack';

export class StagedUploadError extends Error {
  readonly status: number | null;

  constructor(status: number | null, cause?: unknown) {
    super('Could not upload this file. Please retry.', { cause });
    this.name = 'StagedUploadError';
    this.status = status;
  }
}

/** Web and native hosts share one resumable upload and retry policy. */
export function uploadStagedBytes(input: {
  url: string;
  bytes: Uint8Array;
  maxBodyBytes: number;
  creationWithUpload: boolean;
  /** Asked before every request; the upload presents whatever it answers. */
  getAuthorization(): Promise<RequestAuthorization>;
  signal?: AbortSignal;
  httpStack?: HttpStack;
}): Promise<void> {
  input.signal?.throwIfAborted();
  const httpStack = input.httpStack ?? hostUploadStack(input.url);
  const bytes = input.bytes;
  const source =
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
      ? bytes.buffer
      : bytes.slice().buffer;

  return new Promise<void>((resolve, reject) => {
    let settled = false;
    let deniedStatus: number | null = null;
    const finish = (error?: unknown) => {
      if (settled) return;
      settled = true;
      input.signal?.removeEventListener('abort', abort);
      if (error === undefined) resolve();
      else reject(error);
    };
    const upload = new Upload(new Blob([source]), {
      // The ticket owns this exact URL. HEAD resumes a previous attempt; a
      // missing tus resource falls back to POST on the same ticket URL.
      uploadUrl: input.url,
      endpoint: input.url,
      chunkSize: input.maxBodyBytes,
      uploadDataDuringCreation:
        input.creationWithUpload && bytes.byteLength <= input.maxBodyBytes,
      ...(httpStack ? { httpStack } : {}),
      storeFingerprintForResuming: false,
      retryDelays: [0, 500, 1_500, 3_000, 5_000],
      onAfterResponse(_request, response) {
        const status = response.getStatus();
        // tus otherwise falls back from a denied HEAD to a fresh POST.
        if (status === 401 || status === 403) {
          deniedStatus = status;
          throw new StagedUploadError(status);
        }
      },
      onShouldRetry(error) {
        const status = error.originalResponse?.getStatus();
        return (
          deniedStatus === null &&
          !input.signal?.aborted &&
          (status === undefined ||
            status === 0 ||
            status === 409 ||
            status === 423 ||
            status === 429 ||
            status >= 500)
        );
      },
      async onBeforeRequest(request) {
        input.signal?.throwIfAborted();
        const authorization = await input.getAuthorization();
        const xhr: unknown = request.getUnderlyingObject();
        if (xhr !== null && typeof xhr === 'object' && 'withCredentials' in xhr)
          xhr.withCredentials = authorization.credentials === 'include';
        for (const [name, value] of Object.entries(authorization.headers))
          request.setHeader(name, value);
      },
      onSuccess: () => finish(),
      onError(error) {
        finish(
          new StagedUploadError(
            deniedStatus ??
              (error instanceof DetailedError
                ? (error.originalResponse?.getStatus() ?? null)
                : null),
            error,
          ),
        );
      },
    });
    const abort = () => {
      void upload
        .abort()
        .finally(() =>
          finish(
            input.signal?.reason ?? new DOMException('Aborted', 'AbortError'),
          ),
        );
    };
    input.signal?.addEventListener('abort', abort, { once: true });
    if (input.signal?.aborted) abort();
    else upload.start();
  });
}
