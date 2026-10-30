/** An authorized transport's answer that the requested record does not exist. */
export function isTransportNotFound(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === 'object' &&
    'status' in error &&
    error.status === 404
  );
}
