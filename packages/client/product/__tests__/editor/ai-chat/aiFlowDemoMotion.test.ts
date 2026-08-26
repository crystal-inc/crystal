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
  it('publishes deterministic eased start, midpoint, and end frames', async () => {
    const manual = manualClock();
    const frames: Array<Readonly<{ x: number; y: number; progress: number }>> =
      [];
    const controller = new AbortController();
    const motion = runAiFlowMotion({
      from: { x: 10, y: 20 },
      to: { x: 110, y: 220 },
      durationMs: 100,
      signal: controller.signal,
      clock: manual.clock,
      onFrame: (point, progress) => frames.push({ ...point, progress }),
    });

    manual.step(0);
    manual.step(50);
    manual.step(100);
    await motion;

    expect(frames).toEqual([
      { x: 10, y: 20, progress: 0 },
      { x: 60, y: 120, progress: 0.5 },
      { x: 110, y: 220, progress: 1 },
    ]);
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
