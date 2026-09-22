/** Each wait removes its signal listeners; long streams retain no old waiters. */
export function waitForRunDelivery<T>(
  pending: Promise<T>,
  signal: AbortSignal,
  failed: AbortSignal,
): Promise<T | { kind: 'ABORT' } | { kind: 'DELIVERY_FAILED' }> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      signal.removeEventListener('abort', aborted);
      failed.removeEventListener('abort', deliveryFailed);
    };
    const aborted = () => {
      cleanup();
      resolve({ kind: 'ABORT' });
    };
    const deliveryFailed = () => {
      cleanup();
      resolve({ kind: 'DELIVERY_FAILED' });
    };
    signal.addEventListener('abort', aborted, { once: true });
    failed.addEventListener('abort', deliveryFailed, { once: true });
    pending.then(
      (value) => {
        cleanup();
        resolve(value);
      },
      (error: unknown) => {
        cleanup();
        reject(error);
      },
    );
    if (signal.aborted) aborted();
    else if (failed.aborted) deliveryFailed();
  });
}
