/** Runs at most `max` tasks at a time, the rest in the order they came. */
export function createTaskLimit(max: number) {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async function run<T>(
    task: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    if (running >= max)
      await new Promise<void>((resolve) => waiting.push(resolve));
    else running += 1;
    try {
      signal?.throwIfAborted();
      return await task();
    } finally {
      // The place goes to the next one as it is, so nobody slips in between.
      const next = waiting.shift();
      if (next) next();
      else running -= 1;
    }
  };
}
