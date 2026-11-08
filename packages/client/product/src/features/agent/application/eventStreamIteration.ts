/**
 * Reading the agent's event stream without async generators or `for await`.
 *
 * JavaScriptCore in macOS 27.0.1 (WebKit 22625) segfaults while tiering up an async generator
 * that drives another async iterator (`asyncGeneratorUnwrapYieldResumption` →
 * `asyncIteratorNextWithDriver` → `operationOptimize`): the native app's WebContent process
 * crashed twice in a session that streamed agent events, and the window reloaded. Both readers
 * here call `next()` themselves, which runs through ordinary async functions only.
 */

/**
 * The stream as it arrives, with `inspect` run on each item before the reader sees it.
 * `inspect` answers false to end the stream there (the item is not delivered), which also
 * closes the source, as leaving a `for await` early would.
 */
export function inspectStream<T>(
  source: AsyncIterable<T>,
  inspect: (item: T) => boolean,
): AsyncIterable<T> {
  return {
    [Symbol.asyncIterator](): AsyncIterator<T> {
      const iterator = source[Symbol.asyncIterator]();
      let finished = false;
      const close = async (): Promise<IteratorResult<T>> => {
        if (!finished) {
          finished = true;
          await iterator.return?.();
        }
        return { done: true, value: undefined };
      };
      return {
        async next() {
          if (finished) return { done: true, value: undefined };
          const result = await iterator.next();
          if (result.done) {
            finished = true;
            return result;
          }
          return inspect(result.value) ? result : close();
        },
        return: close,
      };
    },
  };
}

/**
 * Hands each item to `onItem` until the stream ends. A throw from `onItem` closes the source;
 * a throw from the source itself propagates without closing it, as with `for await`.
 */
export async function consumeStream<T>(
  source: AsyncIterable<T>,
  onItem: (item: T) => void,
): Promise<void> {
  const iterator = source[Symbol.asyncIterator]();
  for (;;) {
    const result = await iterator.next();
    if (result.done) return;
    try {
      onItem(result.value);
    } catch (error) {
      await iterator.return?.();
      throw error;
    }
  }
}
