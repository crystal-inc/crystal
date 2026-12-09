/** One scheduled helper write: due at `start + index·period`, run in FIFO order. */
export interface WriteRecord {
  readonly index: number;
  readonly scheduledAt: number;
  /** Writes queued or running when this one became due, itself included. */
  readonly backlog: number;
  startedAt?: number;
  finishedAt?: number;
}

export interface WriteClockTimers {
  now(): number;
  setTimer(run: () => void, delayMs: number): unknown;
  clearTimer(handle: unknown): void;
}

const browserTimers: WriteClockTimers = {
  now: () => performance.now(),
  setTimer: (run, delayMs) => setTimeout(run, delayMs),
  clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * Open-loop schedule: a write becomes due at its own time whether or not the
 * previous one has finished, so a slow editor builds a backlog instead of
 * silently lowering the write rate. Late timers release every due write at once.
 */
export function startOpenLoopWriteClock(
  options: {
    readonly periodMs: number;
    readonly writes: number;
    readonly run: (index: number) => Promise<void>;
  },
  timers: WriteClockTimers = browserTimers,
) {
  const { periodMs, writes, run } = options;
  if (!(periodMs > 0) || !Number.isInteger(writes) || writes < 1)
    throw new Error(
      `Invalid write clock: ${writes} writes every ${periodMs} ms`,
    );
  const start = timers.now();
  const records: WriteRecord[] = [];
  const queue: WriteRecord[] = [];
  let running = false;
  let finished = 0;
  let timer: unknown;
  let stopped = false;
  let settle!: { resolve(): void; reject(error: unknown): void };
  const done = new Promise<readonly WriteRecord[]>((resolve, reject) => {
    settle = { resolve: () => resolve(records), reject };
  });
  const fail = (error: unknown) => {
    if (stopped) return;
    stop();
    settle.reject(error);
  };
  const drain = async () => {
    if (running) return;
    running = true;
    while (!stopped && queue.length) {
      const record = queue.shift()!;
      record.startedAt = timers.now();
      try {
        await run(record.index);
      } catch (error) {
        fail(error);
        return;
      }
      record.finishedAt = timers.now();
      if (++finished === writes) {
        stopped = true;
        settle.resolve();
      }
    }
    running = false;
  };
  const release = () => {
    timer = undefined;
    if (stopped) return;
    const due = Math.min(
      writes - 1,
      Math.floor((timers.now() - start) / periodMs),
    );
    while (records.length <= due) {
      const index = records.length;
      const record: WriteRecord = {
        index,
        scheduledAt: start + index * periodMs,
        backlog: queue.length + (running ? 1 : 0) + 1,
      };
      records.push(record);
      queue.push(record);
    }
    if (records.length < writes)
      timer = timers.setTimer(
        release,
        start + records.length * periodMs - timers.now(),
      );
    drain().catch(fail);
  };
  function stop() {
    stopped = true;
    if (timer !== undefined) timers.clearTimer(timer);
    timer = undefined;
  }
  release();
  return {
    startedAt: start,
    records: records as readonly WriteRecord[],
    /** Resolves with every record once all writes finished; rejects on the first failure. */
    done,
    get finished() {
      return finished === writes;
    },
    cancel: stop,
  };
}
