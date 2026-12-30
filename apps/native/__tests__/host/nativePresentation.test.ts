import { describe, expect, it, vi } from 'vitest';
import {
  createTauriRenderCoreHost,
  type TauriInvoke,
} from '../../src/host/tauriRenderCoreHost';
import { inertTextMeasurement } from './_inertTextMeasurement';

const createHost = (invoke: TauriInvoke) =>
  createTauriRenderCoreHost({
    invoke,
    textMeasurement: inertTextMeasurement(),
  });

const snapshot = (presented: string | null, hostInstance = '10') => ({
  hostInstance,
  sceneGeneration: '7',
  presentedSceneGeneration: presented,
});

describe('native presented scene receipt', () => {
  it('grants one bounded cover for opening, never for a capture', async () => {
    const calls: unknown[] = [];
    const host = createHost(async (_command, args) => {
      calls.push(args);
      return snapshot(calls.length === 1 ? null : '7');
    });
    const start = Date.now();
    const signal = new AbortController().signal;
    await host.awaitPresentedScene!(signal, 'covered');
    await host.awaitPresentedScene!(signal);
    expect(calls).toHaveLength(3);
    const first = calls[0] as { coveredUntilMs: number };
    expect(first.coveredUntilMs).toBeGreaterThanOrEqual(start + 4500);
    expect(first.coveredUntilMs).toBeLessThanOrEqual(Date.now() + 5000);
    expect(calls.slice(1)).toEqual([undefined, undefined]);
    host.teardown();
  });

  it('releases unfinished frames before revealing on a failed read', async () => {
    for (const failure of ['malformed', 'rejected']) {
      const hints: (number | undefined)[] = [];
      const host = createHost(async (_command, args) => {
        hints.push(
          (args as { coveredUntilMs?: number } | undefined)?.coveredUntilMs,
        );
        if (hints.length === 2) {
          if (failure === 'malformed') return {};
          throw new Error('receipt unavailable');
        }
        return snapshot(null);
      });
      const receipt = await host.awaitPresentedScene!(
        new AbortController().signal,
        'covered',
      );
      expect(receipt).toBeNull();
      expect(hints).toEqual([expect.any(Number), undefined, 0]);
      host.teardown();
    }
  });

  it('bounds a stalled cover release by the original deadline', async () => {
    vi.useFakeTimers();
    let finish!: () => void;
    let reads = 0;
    const host = createHost(async () => {
      reads += 1;
      if (reads === 2) throw new Error('receipt unavailable');
      if (reads === 3) {
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
      }
      return snapshot(null);
    });
    try {
      const waiting = host.awaitPresentedScene!(
        new AbortController().signal,
        'covered',
      );
      await vi.advanceTimersByTimeAsync(5000);
      expect(reads).toBe(3);
      expect(await waiting).toBeNull();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      finish?.();
      host.teardown();
      vi.useRealTimers();
    }
  });

  it('ends a cancelled cover before the next page starts watching', async () => {
    const hints: (number | undefined)[] = [];
    let finish!: () => void;
    const host = createHost(async (_command, args) => {
      hints.push(
        (args as { coveredUntilMs?: number } | undefined)?.coveredUntilMs,
      );
      if (hints.length === 1) {
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
      }
      return snapshot('7');
    });
    const first = new AbortController();
    const waiting = host.awaitPresentedScene!(first.signal, 'covered');
    first.abort();
    const next = host.awaitPresentedScene!(
      new AbortController().signal,
      'covered',
    );
    expect(await waiting).toBeNull();
    finish();
    expect(await next).toEqual({ hostInstance: '10', sceneGeneration: '7' });
    expect(hints).toEqual([expect.any(Number), 0, expect.any(Number)]);
    host.teardown();
  });

  it('lets the renderer show partial frames before the page uncovers an unfinished scene', async () => {
    vi.useFakeTimers();
    try {
      let coveredUntil = Infinity;
      const host = createHost(async (_command, args) => {
        const hint = (args as { coveredUntilMs?: number } | undefined)
          ?.coveredUntilMs;
        if (hint !== undefined) coveredUntil = hint;
        return snapshot(null);
      });
      let uncoveredAt = 0;
      const waiting = host.awaitPresentedScene!(
        new AbortController().signal,
        'covered',
      ).then(() => {
        uncoveredAt = Date.now();
      });
      await vi.advanceTimersByTimeAsync(5100);
      await waiting;
      // Room for the renderer to finish a slice and put it on the display.
      expect(uncoveredAt - coveredUntil).toBeGreaterThanOrEqual(100);
      host.teardown();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not accept frame application before actual presentation', async () => {
    let presented: string | null = null;
    const invoke = vi.fn(async (command: string) =>
      command === 'read_presentation_state' ? snapshot(presented) : 0,
    ) as TauriInvoke;
    const host = createHost(invoke);
    host.setBackground(0, 0, 0);
    host.render(0, 16);
    let done = false;
    const pending = host.awaitPresentedScene!(
      new AbortController().signal,
    ).then((value) => {
      done = true;
      return value;
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(done).toBe(false);
    presented = '7';
    expect(await pending).toEqual({ hostInstance: '10', sceneGeneration: '7' });
    host.teardown();
  });
  it('rejects a host replacement and malformed or impossible receipts', async () => {
    for (const next of [
      snapshot('7', '11'),
      { ...snapshot('8'), sceneGeneration: '7' },
      { ...snapshot('7'), hostInstance: '' },
    ]) {
      let calls = 0;
      const invoke = vi.fn(async () =>
        ++calls === 1 ? snapshot(null) : next,
      ) as TauriInvoke;
      const host = createHost(invoke);
      expect(
        await host.awaitPresentedScene!(new AbortController().signal),
      ).toBeNull();
      host.teardown();
    }
  });
  it('aborts a pending observation and cannot reuse completion after teardown', async () => {
    let resolve!: (value: unknown) => void;
    const invoke = vi.fn(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    ) as TauriInvoke;
    const host = createHost(invoke);
    const abort = new AbortController();
    const pending = host.awaitPresentedScene!(abort.signal);
    abort.abort();
    expect(await pending).toBeNull();
    host.teardown();
    resolve(snapshot('7'));
    expect(
      await host.awaitPresentedScene!(new AbortController().signal),
    ).toBeNull();
  });
});
