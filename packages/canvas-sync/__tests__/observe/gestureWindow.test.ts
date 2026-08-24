/**
 * When a client speaks while somebody else's hand is moving, and when it decides
 * the hand has stopped.
 *
 * Every case here is a table over a fake clock, because the module takes its
 * timers rather than reaching for them — which is the point of it taking them.
 */

import { describe, expect, it } from 'vitest';
import {
  createGestureWindow,
  createLiveTicker,
  FOREIGN_GESTURE_QUIET_MS,
  LIVE_TICK_INTERVAL_MS,
  type GestureTimer,
  type GestureTimers,
} from '../../src/observe';
import type { SyncWritePhase } from '../../src/protocol';

/**
 * A clock a test moves by hand.
 *
 * Deliberately not vitest's fake timers: this module's whole contract is that it
 * touches no global, and a test that proved it against `setTimeout` would be
 * proving something about the environment rather than about the module.
 */
function fakeTimers(): GestureTimers & { advance(ms: number): void; readonly pending: number } {
  let clock = 0;
  let next = 0;
  const scheduled = new Map<number, { at: number; fn: () => void }>();
  return {
    setTimer: (fn, ms) => {
      const handle = ++next;
      scheduled.set(handle, { at: clock + ms, fn });
      return handle;
    },
    clearTimer: (timer) => {
      scheduled.delete(timer as number);
    },
    advance(ms) {
      const target = clock + ms;
      // One at a time, in time order, so a timer set BY a timer fires at the
      // moment it was set for rather than all at the end.
      for (;;) {
        let due: { handle: number; at: number; fn: () => void } | null = null;
        for (const [handle, entry] of scheduled) {
          if (entry.at > target) continue;
          if (due === null || entry.at < due.at) due = { handle, ...entry };
        }
        if (due === null) break;
        scheduled.delete(due.handle);
        clock = due.at;
        due.fn();
      }
      clock = target;
    },
    get pending() {
      return scheduled.size;
    },
  };
}

describe('the live ticker', () => {
  it('speaks once per interval however fast the far side is', () => {
    const timers = fakeTimers();
    let ticks = 0;
    const ticker = createLiveTicker({ ...timers, tick: () => (ticks += 1) });

    // Sixty frames a second for two seconds — a drag.
    for (let frame = 0; frame < 120; frame += 1) {
      ticker.announce();
      timers.advance(16);
    }

    // Three reports for two seconds of dragging, not a hundred and twenty. The
    // exact count is what makes this a rate rather than "less than before" —
    // one per interval, each re-armed by the first announcement after it fired,
    // so the last one lands at 1536 + 500 and the drag ends before a fourth.
    expect(ticks).toBe(3);
  });

  it('is not a debounce — a continuous stream never silences it', () => {
    const timers = fakeTimers();
    let ticks = 0;
    const ticker = createLiveTicker({ ...timers, tick: () => (ticks += 1) });

    // The failure this module exists to avoid: a debounce restarts on every
    // event, so a hand that never stops moving is a hand nothing ever reports.
    for (let frame = 0; frame < 400; frame += 1) {
      ticker.announce();
      timers.advance(4);
    }

    expect(ticks).toBeGreaterThan(0);
  });

  it('reports a single isolated event one interval later, and only once', () => {
    const timers = fakeTimers();
    let ticks = 0;
    const ticker = createLiveTicker({ ...timers, tick: () => (ticks += 1) });

    ticker.announce();
    timers.advance(LIVE_TICK_INTERVAL_MS - 1);
    expect(ticks).toBe(0);
    timers.advance(1);
    expect(ticks).toBe(1);

    timers.advance(LIVE_TICK_INTERVAL_MS * 10);
    expect(ticks).toBe(1);
  });

  it('drops a pending tick when it is cancelled, and leaves no timer behind', () => {
    const timers = fakeTimers();
    let ticks = 0;
    const ticker = createLiveTicker({ ...timers, tick: () => (ticks += 1) });

    ticker.announce();
    ticker.cancel();
    timers.advance(LIVE_TICK_INTERVAL_MS * 4);

    expect(ticks).toBe(0);
    expect(timers.pending).toBe(0);
  });
});

describe('the gesture window', () => {
  const record = (): { readonly phases: SyncWritePhase[]; report: (phase: SyncWritePhase) => void } => {
    const phases: SyncWritePhase[] = [];
    return { phases, report: (phase) => phases.push(phase) };
  };

  it('says nothing at all until something has been announced', () => {
    const timers = fakeTimers();
    const seen = record();
    createGestureWindow({ ...timers, report: seen.report });

    timers.advance(LIVE_TICK_INTERVAL_MS * 5);
    expect(seen.phases).toEqual([]);
  });

  it('answers one isolated edit with one settle, and no live tick at all', () => {
    const timers = fakeTimers();
    const seen = record();
    const window = createGestureWindow({ ...timers, report: seen.report });

    window.announce();
    timers.advance(FOREIGN_GESTURE_QUIET_MS);

    // ONE frame for an ordinary edit. A design that reported it live and then
    // settled it would apply every rename twice and revert it in between, for
    // no benefit a person could see.
    expect(seen.phases).toEqual(['settle']);
    expect(timers.pending).toBe(0);
  });

  it('follows a drag live and closes it with exactly one settle', () => {
    const timers = fakeTimers();
    const seen = record();
    const window = createGestureWindow({ ...timers, report: seen.report });

    // Two seconds of a held pointer at sixty frames a second.
    for (let frame = 0; frame < 120; frame += 1) {
      window.announce();
      timers.advance(16);
    }
    // The pointer comes up: nothing more is announced.
    timers.advance(FOREIGN_GESTURE_QUIET_MS);

    expect(seen.phases.filter((phase) => phase === 'live')).toHaveLength(4);
    expect(seen.phases.filter((phase) => phase === 'settle')).toHaveLength(1);
    // And the settle is LAST. A live preview arriving after the commit would
    // re-open a gesture that had just been closed.
    expect(seen.phases[seen.phases.length - 1]).toBe('settle');
  });

  it('does not settle while the hand is still moving', () => {
    const timers = fakeTimers();
    const seen = record();
    const window = createGestureWindow({ ...timers, report: seen.report });

    // Gaps of just under the quiet window: a hand that is moving slowly, or a
    // tool announcing in coarse batches. Still one gesture.
    for (let frame = 0; frame < 10; frame += 1) {
      window.announce();
      timers.advance(FOREIGN_GESTURE_QUIET_MS - 1);
    }

    expect(seen.phases).not.toContain('settle');
  });

  it('reads a pause longer than the window as the end — the heuristic, stated', () => {
    const timers = fakeTimers();
    const seen = record();
    const window = createGestureWindow({ ...timers, report: seen.report });

    window.announce();
    // A designer holding the pointer down and motionless is indistinguishable
    // from one who has let go, because no tool this feature speaks to says
    // which. So this settles, and the cost of being wrong is stated where the
    // window is defined: the movement lands as two undo entries rather than
    // one. Nothing is lost and nothing is misplaced.
    timers.advance(FOREIGN_GESTURE_QUIET_MS + 1);
    window.announce();
    timers.advance(FOREIGN_GESTURE_QUIET_MS + 1);

    expect(seen.phases).toEqual(['settle', 'settle']);
  });

  it('cancels a gesture in flight without reporting it', () => {
    const timers = fakeTimers();
    const seen = record();
    const window = createGestureWindow({ ...timers, report: seen.report });

    window.announce();
    timers.advance(16);
    // The connection went away. A settle nobody can hear is not a settle, and
    // the far side is told by the state this client reports when it returns.
    window.cancel();
    timers.advance(LIVE_TICK_INTERVAL_MS * 4);

    expect(seen.phases).toEqual([]);
    expect(timers.pending).toBe(0);
  });

  it('takes its two durations from the caller, so a test states what it means', () => {
    const timers = fakeTimers();
    const seen = record();
    const window = createGestureWindow({ ...timers, report: seen.report, tickMs: 100, quietMs: 40 });

    // Six announcements twenty apart: never quiet for forty, so the gesture
    // holds, and past a hundred, so the tick fires once.
    for (let step = 0; step < 6; step += 1) {
      window.announce();
      timers.advance(20);
    }
    timers.advance(40);

    expect(seen.phases).toEqual(['live', 'settle']);
  });

  it('holds the quiet window well clear of the gap between two frames of a drag', () => {
    // Not an assertion about behaviour — an assertion about the NUMBER, which is
    // a judgement rather than a measurement and is the one thing here nothing
    // else can check. A pointer announces every frame; the window has to be an
    // order of magnitude above that gap to read a continuous drag as one
    // gesture, and well under a second to keep an ordinary edit feeling
    // immediate. Changing it should mean changing this line deliberately.
    expect(FOREIGN_GESTURE_QUIET_MS).toBeGreaterThan(16 * 8);
    expect(FOREIGN_GESTURE_QUIET_MS).toBeLessThan(LIVE_TICK_INTERVAL_MS);
  });
});

describe('the timers it is handed', () => {
  it('never reaches for a global one', () => {
    // A figma plugin's main thread is a minimal JavaScript environment, and this
    // module is loaded there. It is proved the same way the SDK proves its
    // artifact makes no codec: take the global away and see whether anything
    // notices.
    const timers = fakeTimers();
    const seen: SyncWritePhase[] = [];
    const window = createGestureWindow({ ...timers, report: (phase) => seen.push(phase) });

    const globals = globalThis as unknown as Record<string, unknown>;
    const priorSet = globals.setTimeout;
    const priorClear = globals.clearTimeout;
    try {
      delete globals.setTimeout;
      delete globals.clearTimeout;
      window.announce();
      timers.advance(FOREIGN_GESTURE_QUIET_MS);
    } finally {
      globals.setTimeout = priorSet;
      globals.clearTimeout = priorClear;
    }

    expect(seen).toEqual(['settle']);
  });

  it('hands a timer back exactly as it was given, never inspecting it', () => {
    // The handle type is `unknown` on purpose: `setTimeout` answers with a
    // number in a browser and an object in Node, and a module that read either
    // would work in one runtime and not the other.
    const handles: GestureTimer[] = [];
    const cleared: GestureTimer[] = [];
    const badge = { id: 'not-a-number' };
    const window = createGestureWindow({
      setTimer: () => {
        handles.push(badge);
        return badge;
      },
      clearTimer: (timer) => cleared.push(timer),
      report: () => undefined,
    });

    window.announce();
    window.cancel();

    expect(handles.length).toBeGreaterThan(0);
    expect(cleared).toContain(badge);
  });
});
