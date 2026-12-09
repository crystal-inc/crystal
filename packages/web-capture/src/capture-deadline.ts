import { CaptureTimeoutError } from './capture-host';

/**
 * Settle with `work`, or reject with `signal.reason` the moment `signal` aborts — whichever comes
 * first. The abandoned `work` keeps running; the caller owns tearing down whatever it runs on (the
 * capture closes its browser on the same signal, which rejects every pending Playwright call).
 */
export function raceAbort<T>(
  work: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  if (signal.aborted) {
    work.catch(() => {});
    return Promise.reject(signal.reason);
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

/** Bound one capture step: reject with `CaptureTimeoutError` if `work` has not settled within `ms`. */
export function withinMs<T>(
  work: Promise<T>,
  ms: number,
  step: string,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(
    () =>
      controller.abort(
        new CaptureTimeoutError(`capture step "${step}" exceeded ${ms}ms`),
      ),
    ms,
  );
  return raceAbort(work, controller.signal).finally(() => clearTimeout(timer));
}
