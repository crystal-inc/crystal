// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import {
  installEntryScope,
  type EntryBinding,
  type EntryScope,
} from '../../../src/html-export/runtime/entryScope';

type Callback = (...args: unknown[]) => void;

/**
 * A window whose timers and animation frames are manual queues numbered from 1
 * each, so a timeout id and a frame id collide exactly as they may in a browser.
 * `cancelIsNoop` simulates a host that fails to cancel, leaving a survivor.
 */
function fakeWindow(options: { cancelIsNoop?: boolean } = {}) {
  const timers = new Map<number, { fn: Callback; repeat: boolean }>();
  const frames = new Map<number, Callback>();
  let nextTimer = 1;
  let nextFrame = 1;
  const target = new EventTarget();
  const win = Object.assign(target, {
    EventTarget,
    setTimeout: (fn: Callback) => {
      timers.set(nextTimer, { fn, repeat: false });
      return nextTimer++;
    },
    setInterval: (fn: Callback) => {
      timers.set(nextTimer, { fn, repeat: true });
      return nextTimer++;
    },
    clearTimeout: (id: number) => {
      if (!options.cancelIsNoop) timers.delete(id);
    },
    clearInterval: (id: number) => {
      if (!options.cancelIsNoop) timers.delete(id);
    },
    requestAnimationFrame: (fn: Callback) => {
      frames.set(nextFrame, fn);
      return nextFrame++;
    },
    cancelAnimationFrame: (id: number) => {
      if (!options.cancelIsNoop) frames.delete(id);
    },
  });
  return {
    win: win as unknown as Window,
    page: win,
    /** Fires every queued timer once (intervals stay queued). */
    runTimers() {
      for (const [id, timer] of [...timers]) {
        if (!timer.repeat) timers.delete(id);
        timer.fn();
      }
    },
    /** Fires the frames queued before this call. */
    runFrame() {
      const due = [...frames];
      frames.clear();
      for (const [, fn] of due) fn(0);
    },
    pending: () => ({ timers: timers.size, frames: frames.size }),
  };
}

const binding = (entryId = 'e1'): EntryBinding => ({
  entryId,
  nodeId: 'n1',
  element: {} as HTMLElement,
});

let scope: EntryScope | null = null;
afterEach(() => {
  scope?.dispose();
  scope = null;
});

describe('installEntryScope', () => {
  it('lets an entry re-add a once listener after it fired, and it fires again', () => {
    const { win } = fakeWindow();
    const errors: unknown[] = [];
    scope = installEntryScope(win, (_, e) => errors.push(e));
    const b = binding();
    const target = new EventTarget();
    const log: string[] = [];
    const listener = () => log.push('fired');
    scope.run(b, () =>
      target.addEventListener('ping', listener, { once: true }),
    );
    target.dispatchEvent(new Event('ping'));
    target.dispatchEvent(new Event('ping'));
    expect(log).toEqual(['fired']);
    scope.run(b, () =>
      target.addEventListener('ping', listener, { once: true }),
    );
    target.dispatchEvent(new Event('ping'));
    expect(log).toEqual(['fired', 'fired']);
    // Re-added from inside itself: still a fresh registration each time.
    const again = () => {
      log.push('again');
      target.addEventListener('pong', again, { once: true });
    };
    scope.run(b, () => target.addEventListener('pong', again, { once: true }));
    target.dispatchEvent(new Event('pong'));
    target.dispatchEvent(new Event('pong'));
    expect(log.filter((x) => x === 'again')).toHaveLength(2);
    scope.release(b);
    target.dispatchEvent(new Event('pong'));
    expect(log.filter((x) => x === 'again')).toHaveLength(2);
    expect(errors).toEqual([]);
  });

  it('lets an entry re-add a listener after its signal aborted', () => {
    const { win } = fakeWindow();
    scope = installEntryScope(win, () => {});
    const b = binding();
    const target = new EventTarget();
    const log: string[] = [];
    const listener = () => log.push('fired');
    const first = new AbortController();
    scope.run(b, () =>
      target.addEventListener('ping', listener, { signal: first.signal }),
    );
    target.dispatchEvent(new Event('ping'));
    first.abort();
    target.dispatchEvent(new Event('ping'));
    expect(log).toEqual(['fired']);
    const second = new AbortController();
    scope.run(b, () =>
      target.addEventListener('ping', listener, { signal: second.signal }),
    );
    target.dispatchEvent(new Event('ping'));
    expect(log).toEqual(['fired', 'fired']);
  });

  it('release still removes once, signal and plain listeners', () => {
    const { win } = fakeWindow();
    scope = installEntryScope(win, () => {});
    const b = binding();
    const target = new EventTarget();
    const log: string[] = [];
    const controller = new AbortController();
    scope.run(b, () => {
      target.addEventListener('ping', () => log.push('once'), { once: true });
      target.addEventListener('ping', () => log.push('signal'), {
        signal: controller.signal,
      });
      target.addEventListener('ping', () => log.push('plain'));
    });
    scope.release(b);
    target.dispatchEvent(new Event('ping'));
    controller.abort();
    expect(log).toEqual([]);
  });

  it('cancels both an animation-frame loop and a timeout whose ids collide', () => {
    const fake = fakeWindow();
    const page = fake.page as unknown as Window;
    scope = installEntryScope(fake.win, () => {});
    const b = binding();
    const log: string[] = [];
    let timeoutId: unknown;
    let frameId: unknown;
    scope.run(b, () => {
      const loop = () => {
        log.push('frame');
        page.requestAnimationFrame(loop);
      };
      frameId = page.requestAnimationFrame(loop);
      timeoutId = page.setTimeout(() => log.push('timeout'), 10);
    });
    expect(frameId).toBe(timeoutId);
    fake.runFrame();
    expect(log).toEqual(['frame']);
    scope.release(b);
    expect(fake.pending()).toEqual({ timers: 0, frames: 0 });
    fake.runFrame();
    fake.runTimers();
    expect(log).toEqual(['frame']);
  });

  it('cancels the right kind when an entry clears one of two colliding ids', () => {
    const fake = fakeWindow();
    const page = fake.page as unknown as Window;
    scope = installEntryScope(fake.win, () => {});
    const b = binding();
    const log: string[] = [];
    scope.run(b, () => {
      const frame = page.requestAnimationFrame(() => log.push('frame'));
      page.setTimeout(() => log.push('timeout'), 10);
      page.cancelAnimationFrame(frame);
    });
    // The timeout is still tracked, so release cancels it.
    scope.release(b);
    fake.runFrame();
    fake.runTimers();
    expect(log).toEqual([]);
  });

  it('does not track or run registrations made under a released binding', () => {
    const fake = fakeWindow();
    const page = fake.page as unknown as Window;
    scope = installEntryScope(fake.win, () => {});
    const b = binding();
    const log: string[] = [];
    scope.run(b, () => {});
    scope.release(b);
    const target = new EventTarget();
    scope.run(b, () => {
      page.setTimeout(() => log.push('timeout'), 0);
      page.requestAnimationFrame(() => log.push('frame'));
      target.addEventListener('ping', () => log.push('listener'));
    });
    expect(fake.pending()).toEqual({ timers: 0, frames: 0 });
    fake.runTimers();
    fake.runFrame();
    target.dispatchEvent(new Event('ping'));
    expect(log).toEqual([]);
  });

  it('does not run a surviving callback of a released binding', () => {
    const fake = fakeWindow({ cancelIsNoop: true });
    const page = fake.page as unknown as Window;
    const errors: unknown[] = [];
    scope = installEntryScope(fake.win, (_, e) => errors.push(e));
    const b = binding();
    const log: string[] = [];
    scope.run(b, () => {
      page.setInterval(() => {
        log.push('tick');
        // Would re-register under the released binding if it ran.
        page.setTimeout(() => log.push('late'), 0);
      }, 10);
      page.requestAnimationFrame(() => log.push('frame'));
    });
    scope.release(b);
    fake.runTimers();
    fake.runFrame();
    fake.runTimers();
    expect(log).toEqual([]);
    expect(errors).toEqual([]);
  });
});
