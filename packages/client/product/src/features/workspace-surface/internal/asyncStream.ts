/**
 * Adapt a callback-style subscription into an AsyncIterable. Every event the
 * subscribe callback pushes becomes a value the consumer can `for await`; the
 * iterable completes when the AbortSignal fires.
 *
 * Cross-cutting helper used by every workspace-surface event factory (scene,
 * selection, viewport, tool, page, tokens, awareness) — kept here so the
 * import path doesn't mislead readers into thinking it's scene-specific.
 */
export function makeStream<T>(
  signal: AbortSignal | undefined,
  subscribe: (push: (event: T) => void) => () => void,
): AsyncIterable<T> {
  return {
    [Symbol.asyncIterator](): AsyncIterator<T> {
      const queue: T[] = [];
      const waiters: Array<(result: IteratorResult<T>) => void> = [];
      let done = false;

      const push = (event: T) => {
        if (done) return;
        const w = waiters.shift();
        if (w) w({ value: event, done: false });
        else queue.push(event);
      };

      const finish = () => {
        done = true;
        while (waiters.length)
          waiters.shift()!({ value: undefined as never, done: true });
      };

      const unsubscribe = subscribe(push);
      signal?.addEventListener(
        'abort',
        () => {
          unsubscribe();
          finish();
        },
        { once: true },
      );

      return {
        async next(): Promise<IteratorResult<T>> {
          if (queue.length) return { value: queue.shift()!, done: false };
          if (done) return { value: undefined as never, done: true };
          return new Promise<IteratorResult<T>>((resolve) =>
            waiters.push(resolve),
          );
        },
        async return(): Promise<IteratorResult<T>> {
          unsubscribe();
          finish();
          return { value: undefined as never, done: true };
        },
      };
    },
  };
}
