/**
 * Whether a product-access check failed for a reason that says nothing about
 * the account: the network, a timeout, rate limiting or a server error. Such a
 * failure may fall back to the remembered local library, and it never revokes
 * access that was already verified. A refusal (401/403), another account or a
 * revision that went backwards is not transient.
 */
export function isTransientProductAccessFailure(error: unknown): boolean {
  if (typeof error === 'string') {
    const status = /HTTP_(\d+)/.exec(error)?.[1];
    return (
      status === undefined ||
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
    return isTransientProductAccessFailure(error.cause);
  return (
    error instanceof TypeError ||
    (error instanceof Error &&
      /network|fetch|offline|unavailable|verify product access/i.test(
        error.message,
      ))
  );
}
