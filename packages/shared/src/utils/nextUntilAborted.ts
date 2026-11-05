/** Release this read's owner even if a cancelled streaming response never settles its next/return. */
export function nextUntilAborted<T>(
  iterator: AsyncIterator<T>,
  signal: AbortSignal,
): Promise<IteratorResult<T>> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const clean = () => {
      settled = true;
      signal.removeEventListener('abort', stop);
    };
    const stop = () => {
      if (settled) return;
      clean();
      resolve({ done: true, value: undefined });
      try {
        void iterator.return?.().catch(() => undefined);
      } catch {
        // Best-effort iterator cleanup cannot retain the owner or replace its outcome.
      }
    };
    if (signal.aborted) {
      stop();
      return;
    }
    signal.addEventListener('abort', stop, { once: true });
    try {
      void iterator.next().then(
        (result) => {
          if (settled) return;
          clean();
          resolve(result);
        },
        (error: unknown) => {
          if (settled) return;
          clean();
          reject(error);
        },
      );
    } catch (error) {
      clean();
      reject(error);
    }
  });
}
