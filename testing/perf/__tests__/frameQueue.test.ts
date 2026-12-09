import { afterEach, describe, expect, it } from 'vitest';
import { createFrameQueue } from '../src/env/frameQueue';

let queue: ReturnType<typeof createFrameQueue> | null = null;
afterEach(() => {
  queue?.restore();
  queue = null;
});

describe('frame queue', () => {
  it('runs exactly one frame per flush even when a callback re-arms', () => {
    queue = createFrameQueue();
    const seen: number[] = [];
    let n = 0;
    const tick = () => {
      seen.push(n);
      n += 1;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);

    queue.flushFrames(1);
    expect(seen).toEqual([0]);

    queue.flushFrames(1);
    expect(seen).toEqual([0, 1]);
  });

  it('reports how many callbacks are pending', () => {
    queue = createFrameQueue();
    requestAnimationFrame(() => {});
    requestAnimationFrame(() => {});
    expect(queue.pending()).toBe(2);
  });

  it('runs a self-re-arming callback exactly twice for a single flushFrames(2) call', () => {
    queue = createFrameQueue();
    const seen: number[] = [];
    let n = 0;
    const tick = () => {
      seen.push(n);
      n += 1;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);

    const ran = queue.flushFrames(2);

    expect(ran).toBe(2);
    expect(seen).toEqual([0, 1]);
  });
});
