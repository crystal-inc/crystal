import { ZodError } from 'zod';

/** A cold protected library may reopen offline; retaining a server grant additionally requires an I/O failure. */
export function mayRecoverProductAccess(
  error: unknown,
  scope: 'offline-library' | 'verified-runtime',
): boolean {
  if (
    scope === 'verified-runtime' &&
    (error instanceof SyntaxError || error instanceof ZodError)
  )
    return false;
  if (typeof error === 'string') {
    const status = /HTTP_(\d+)/.exec(error)?.[1];
    return (
      (status === undefined &&
        (scope === 'offline-library' ||
          error === 'LOCAL_VERIFICATION_UNAVAILABLE')) ||
      Number(status) >= 500 ||
      status === '408' ||
      status === '429'
    );
  }
  if (typeof error !== 'object' || error === null) return false;
  if ('code' in error) return error.code === 'LOCAL_VERIFICATION_UNAVAILABLE';
  if ('status' in error && typeof error.status === 'number')
    return error.status >= 500 || error.status === 408 || error.status === 429;
  if ('cause' in error && error.cause !== undefined)
    return mayRecoverProductAccess(error.cause, scope);
  if (error instanceof TypeError)
    return (
      scope === 'offline-library' ||
      /^(failed to fetch|fetch failed|load failed|network request failed|networkerror when attempting to fetch resource)/i.test(
        error.message,
      )
    );
  return (
    error instanceof Error &&
    /network|fetch|offline|unavailable|verify product access/i.test(
      error.message,
    )
  );
}
