import { describe, expect, it, vi } from 'vitest';
import {
  runAiFlowMotion,
  type AiFlowMotionClock,
} from '@/features/editor/ai-chat/aiFlowDemoMotion';

function manualClock() {
  let now = 0;
  let nextId = 1;
  let scheduled: FrameRequestCallback | null = null;
  const cancelFrame = vi.fn();
  const clock: AiFlowMotionClock = {
    now: () => now,
    requestFrame: (callback) => {
      scheduled = callback;
      return nextId++;
    },
    cancelFrame,
  };
  return {
    clock,
    cancelFrame,
    step(nextNow: number) {
      now = nextNow;
      const callback = scheduled;
      scheduled = null;
      if (callback) callback(nextNow);
    },
  };
}

describe('runAiFlowMotion', () => {
  it('accelerates, leans into travel, and settles exactly on its target', async () => {
    const manual = manualClock();
    const frames: Array<
      Readonly<{
        x: number;
        y: number;
        progress: number;
        speed: number;
        tilt: number;
      }>
    > = [];
    const controller = new AbortController();
    const motion = runAiFlowMotion({
      from: { x: 0, y: 0 },
      to: { x: 100, y: 50 },
      durationMs: 650,
      signal: controller.signal,
      clock: manual.clock,
      onFrame: (point, progress, dynamics) => {
        if (!dynamics) throw new Error('Expected cursor dynamics');
        frames.push({ ...point, progress, ...dynamics });
      },
    });

    for (let now = 0; now <= 656; now += 16) manual.step(now);
    await motion;

    const accelerationFrame = frames[1];
    const earlyFrame = frames[4];
    const peakSpeed = Math.max(...frames.map((frame) => frame.speed));
    const lastFrame = frames.at(-1);

    expect(earlyFrame?.x).toBeGreaterThan(15);
    expect(earlyFrame?.speed).toBeGreaterThan(0);
    expect(earlyFrame?.tilt).toBeGreaterThan(0);
    expect(earlyFrame?.tilt).toBeLessThanOrEqual(8);
    expect(peakSpeed).toBeGreaterThan(accelerationFrame?.speed ?? Infinity);
    expect(lastFrame).toEqual({
      x: 100,
      y: 50,
      progress: 1,
      speed: 0,
      tilt: 0,
    });
  });

  it('keeps an active drag monotonic without overshooting its frame', async () => {
    const manual = manualClock();
    const points: Array<Readonly<{ x: number; y: number }>> = [];
    const motion = runAiFlowMotion({
      from: { x: 10, y: 20 },
      to: { x: 110, y: 220 },
      durationMs: 320,
      signal: new AbortController().signal,
      path: 'direct',
      clock: manual.clock,
      onFrame: (point) => points.push(point),
    });

    for (let now = 0; now <= 320; now += 16) manual.step(now);
    await motion;

    expect(points.at(-1)).toEqual({ x: 110, y: 220 });
    for (let index = 1; index < points.length; index += 1) {
      expect(points[index]!.x).toBeGreaterThanOrEqual(points[index - 1]!.x);
      expect(points[index]!.y).toBeGreaterThanOrEqual(points[index - 1]!.y);
      expect(points[index]!.x).toBeLessThanOrEqual(110);
      expect(points[index]!.y).toBeLessThanOrEqual(220);
    }
  });

  it('cancels its pending frame and rejects when the task stops', async () => {
    const manual = manualClock();
    const controller = new AbortController();
    const motion = runAiFlowMotion({
      from: { x: 0, y: 0 },
      to: { x: 10, y: 10 },
      durationMs: 100,
      signal: controller.signal,
      clock: manual.clock,
      onFrame: () => undefined,
    });

    controller.abort();

    await expect(motion).rejects.toMatchObject({ name: 'AbortError' });
    expect(manual.cancelFrame).toHaveBeenCalledOnce();
  });
});
