export class RequestDeadlineError extends Error {
  readonly status = 408;
  constructor() {
    super('Request attempt timed out after 60000ms');
    this.name = 'RequestDeadlineError';
  }
}

/** One portable deadline for admission, HTTP and body handling. Callers must
 * check the provided signal before starting subsequent work after an await. */
export async function withRequestDeadline<T>(
  lifetime: AbortSignal,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  if (lifetime.aborted) throw lifetime.reason;
  const request = new AbortController();
  let rejectAbort!: (reason: unknown) => void;
  const aborted = new Promise<never>((_resolve, reject) => {
    rejectAbort = reject;
  });
  const abort = (reason: unknown) => {
    request.abort(reason);
    rejectAbort(reason);
  };
  const withdraw = () => abort(lifetime.reason);
  lifetime.addEventListener('abort', withdraw, { once: true });
  const timer = setTimeout(() => abort(new RequestDeadlineError()), 60000);
  try {
    // Promise.race observes late rejection too, even when the operation ignores abort.
    return await Promise.race([
      Promise.resolve().then(() => {
        if (request.signal.aborted) throw request.signal.reason;
        return run(request.signal);
      }),
      aborted,
    ]);
  } finally {
    clearTimeout(timer);
    lifetime.removeEventListener('abort', withdraw);
  }
}
