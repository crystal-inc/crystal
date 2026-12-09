import { describe, expect, it } from 'vitest';
import {
  startOpenLoopWriteClock,
  type WriteClockTimers,
} from '@/features/e2e-fixtures/perf/openLoopWriteClock';

/** A manual clock: timers fire only when the test advances time. */
function manualTimers(lateByMs = 0) {
  let now = 1000;
  let pending: { at: number; run: () => void } | null = null;
  const timers: WriteClockTimers = {
    now: () => now,
    setTimer(run, delayMs) {
      const timer = { at: now + Math.max(0, delayMs) + lateByMs, run };
      pending = timer;
      return timer;
    },
    clearTimer(handle) {
      if (pending === handle) pending = null;
    },
  };
  const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  return {
    timers,
    get now() {
      return now;
    },
    async advanceTo(at: number) {
      await flush();
      while (pending && pending.at <= at) {
        const timer = pending;
        pending = null;
        now = timer.at;
        timer.run();
        await flush();
      }
      now = at;
      await flush();
    },
  };
}

describe('open-loop write clock', () => {
  it('starts each write at start + k·T when the editor keeps up', async () => {
    const clock = manualTimers();
    const started: number[] = [];
    const handle = startOpenLoopWriteClock(
      {
        periodMs: 250,
        writes: 4,
        run: async () => {
          started.push(clock.now);
        },
      },
      clock.timers,
    );
    await clock.advanceTo(2000);
    const records = await handle.done;
    expect(started).toEqual([1000, 1250, 1500, 1750]);
    expect(records.map((r) => r.scheduledAt)).toEqual([1000, 1250, 1500, 1750]);
    expect(records.map((r) => r.backlog)).toEqual([1, 1, 1, 1]);
    expect(handle.finished).toBe(true);
  });

  it('keeps the schedule while a slow write runs and drains the backlog FIFO', async () => {
    const clock = manualTimers();
    const order: number[] = [];
    let release!: () => void;
    const handle = startOpenLoopWriteClock(
      {
        periodMs: 100,
        writes: 4,
        run: (index) => {
          order.push(index);
          return index === 0
            ? new Promise<void>((resolve) => {
                release = resolve;
              })
            : Promise.resolve();
        },
      },
      clock.timers,
    );
    await clock.advanceTo(1350);
    // Writes 1..3 became due on time although write 0 is still running.
    expect(handle.records.map((r) => r.scheduledAt)).toEqual([
      1000, 1100, 1200, 1300,
    ]);
    expect(handle.records.map((r) => r.backlog)).toEqual([1, 2, 3, 4]);
    expect(order).toEqual([0]);
    release();
    const records = await handle.done;
    expect(order).toEqual([0, 1, 2, 3]);
    expect(records.map((r) => r.startedAt! - r.scheduledAt)).toEqual([
      0, 250, 150, 50,
    ]);
  });

  it('releases every write that fell due while its timer was late, without losing one', async () => {
    const clock = manualTimers(230);
    const handle = startOpenLoopWriteClock(
      { periodMs: 100, writes: 5, run: async () => {} },
      clock.timers,
    );
    await clock.advanceTo(5000);
    const records = await handle.done;
    expect(records.map((r) => r.index)).toEqual([0, 1, 2, 3, 4]);
    expect(records.map((r) => r.scheduledAt)).toEqual([
      1000, 1100, 1200, 1300, 1400,
    ]);
    // Timer due at 1100 fires at 1330: writes 1..3 are released together.
    expect(records[1]!.startedAt).toBe(1330);
    expect(records.every((r) => r.startedAt! >= r.scheduledAt)).toBe(true);
  });

  it('stops scheduling after the first failed write', async () => {
    const clock = manualTimers();
    const ran: number[] = [];
    const handle = startOpenLoopWriteClock(
      {
        periodMs: 100,
        writes: 4,
        run: async (index) => {
          ran.push(index);
          if (index === 1) throw new Error('geometry failed');
        },
      },
      clock.timers,
    );
    const outcome = handle.done.catch((error: Error) => error.message);
    await clock.advanceTo(2000);
    expect(await outcome).toBe('geometry failed');
    expect(ran).toEqual([0, 1]);
    expect(handle.finished).toBe(false);
  });

  it('refuses an empty or non-positive schedule', () => {
    const run = async () => {};
    expect(() =>
      startOpenLoopWriteClock({ periodMs: 0, writes: 4, run }),
    ).toThrow();
    expect(() =>
      startOpenLoopWriteClock({ periodMs: 100, writes: 0, run }),
    ).toThrow();
  });
});
