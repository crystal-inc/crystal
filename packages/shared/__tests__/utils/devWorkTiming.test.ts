import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createDevWorkTimingRecorder,
  measureDevWork,
  startDevWorkTiming,
  type DevWorkTimingRecorder,
} from '../../src/utils/devWorkTiming';

const owned: DevWorkTimingRecorder[] = [];
function recorder(...args: Parameters<typeof createDevWorkTimingRecorder>) {
  const value = createDevWorkTimingRecorder(...args);
  owned.push(value);
  return value;
}
afterEach(() => {
  for (const value of owned.splice(0)) value.dispose();
  vi.restoreAllMocks();
});

describe('development work timing', () => {
  it('does not read a clock or build metadata without a recorder', () => {
    const now = vi.spyOn(performance, 'now');
    const details = vi.fn(() => ({ count: 400 }));
    const work = vi.fn(() => 42);
    expect(measureDevWork('disabled', work, details)).toBe(42);
    startDevWorkTiming('disabled', details)();
    expect(work).toHaveBeenCalledOnce();
    expect(now).not.toHaveBeenCalled();
    expect(details).not.toHaveBeenCalled();
  });

  it('links inclusive nested durations on one monotonic clock', () => {
    const output = recorder();
    let time = 10;
    vi.spyOn(performance, 'now').mockImplementation(() => time);
    measureDevWork('outer', () => {
      time = 12;
      measureDevWork(
        'inner',
        () => {
          time = 17;
        },
        () => ({ roots: 400 }),
      );
      time = 20;
    });
    const [inner, outer] = output.drain().spans;
    expect(outer).toMatchObject({
      stage: 'outer',
      startedMs: 10,
      durationMs: 10,
      parentId: null,
    });
    expect(inner).toMatchObject({
      stage: 'inner',
      startedMs: 12,
      durationMs: 5,
      parentId: outer?.id,
      details: { roots: 400 },
    });
    expect(output.drain()).toEqual({ spans: [], dropped: 0 });
  });

  it('preserves the original error and restores the parent after a throw', () => {
    const output = recorder();
    const error = new Error('work failed');
    expect(() =>
      measureDevWork('failed', () => {
        throw error;
      }),
    ).toThrow(error);
    measureDevWork('next', () => 0);
    expect(output.drain().spans).toMatchObject([
      { stage: 'failed', outcome: 'threw', parentId: null },
      { stage: 'next', outcome: 'completed', parentId: null },
    ]);
  });

  it('bounds the buffer and reports missing evidence explicitly', () => {
    const output = recorder();
    for (let i = 0; i < 3000; i++) measureDevWork('work', () => i);
    const batch = output.drain();
    expect(batch.spans).toHaveLength(2048);
    expect(batch.dropped).toBe(952);
    expect(output.drain()).toEqual({ spans: [], dropped: 0 });
  });

  it('reserves each recorder’s capacity for the spans it accepts', () => {
    const all = recorder();
    const focused = recorder((span) => span.stage === 'edit');
    for (let i = 0; i < 3000; i++) measureDevWork('animation', () => i);
    measureDevWork('edit', () => 42);
    expect(focused.drain()).toMatchObject({
      spans: [{ stage: 'edit' }],
      dropped: 0,
    });
    expect(all.drain().dropped).toBe(953);
  });

  it('does not leak late asynchronous work into a new recording', () => {
    const previous = recorder();
    const end = startDevWorkTiming('queued');
    previous.dispose();
    const next = recorder();
    const now = vi.spyOn(performance, 'now');
    end();
    end();
    expect(previous.drain()).toEqual({ spans: [], dropped: 0 });
    expect(next.drain()).toEqual({ spans: [], dropped: 0 });
    expect(now).not.toHaveBeenCalled();
  });

  it('keeps independent recorder ownership and captures metadata at start', () => {
    const first = recorder();
    const second = recorder();
    let pending = 2;
    const end = startDevWorkTiming('wait', () => ({ pending }));
    pending = 0;
    first.dispose();
    end('threw');
    end();
    expect(second.drain().spans).toMatchObject([
      { stage: 'wait', outcome: 'threw', details: { pending: 2 } },
    ]);
    expect(first.drain()).toEqual({ spans: [], dropped: 0 });
  });
});
