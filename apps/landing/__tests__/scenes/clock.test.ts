import { describe, expect, it, vi } from 'vitest';
import {
  createSceneClock,
  type ClockEnv,
  type SceneDefinition,
} from '../../scenes/kit/runtime/clock';

type FakeAnimation = {
  currentTime: number | null;
  pause: ReturnType<typeof vi.fn>;
};

function setup(
  overrides: Partial<SceneDefinition> = {},
  animations: Array<{ animation: FakeAnimation; start: number }> = [],
) {
  const frames: Array<{ id: number; cb: (now: number) => void }> = [];
  let nextId = 1;
  const cancelFrame = vi.fn((id: number) => {
    const index = frames.findIndex((frame) => frame.id === id);
    if (index >= 0) frames.splice(index, 1);
  });
  const env: ClockEnv = {
    requestFrame: (cb) => {
      const id = nextId++;
      frames.push({ id, cb });
      return id;
    },
    cancelFrame,
    animations: () =>
      animations.map((entry) => entry.animation as unknown as Animation),
    startOf: (animation) =>
      animations.find((entry) => entry.animation === (animation as unknown))
        ?.start ?? 0,
  };
  const render = vi.fn();
  const scene: SceneDefinition = {
    id: 'test',
    duration: 10000,
    still: 5000,
    loop: false,
    labels: {},
    render,
    ...overrides,
  };
  const clock = createSceneClock(scene, env);
  const flush = (now: number) => {
    const pending = frames.splice(0);
    pending.forEach((frame) => frame.cb(now));
  };
  return { clock, render, flush, cancelFrame, frames };
}

const fake = (): FakeAnimation => ({ currentTime: null, pause: vi.fn() });

describe('scene clock', () => {
  it('seek renders the scene and sets every animation to t minus its start', () => {
    const animation = fake();
    const { clock, render } = setup({}, [{ animation, start: 1000 }]);
    clock.seek(4000);
    expect(render).toHaveBeenLastCalledWith(4000);
    expect(animation.pause).toHaveBeenCalled();
    expect(animation.currentTime).toBe(3000);
  });

  it('animations that have not started get a negative time', () => {
    const animation = fake();
    const { clock } = setup({}, [{ animation, start: 5000 }]);
    clock.seek(2000);
    expect(animation.currentTime).toBe(-3000);
  });

  it('seek clamps to [0, duration] when not looping', () => {
    const { clock, render } = setup();
    clock.seek(12000);
    expect(render).toHaveBeenLastCalledWith(10000);
    clock.seek(-50);
    expect(render).toHaveBeenLastCalledWith(0);
  });

  it('play advances by frame deltas and loops past duration', () => {
    const { clock, render, flush } = setup({ loop: true });
    clock.seek(9900);
    clock.play();
    flush(0);
    flush(300);
    expect(render).toHaveBeenLastCalledWith(200);
    expect(clock.time).toBe(200);
  });

  it('setRange loops playback within one segment', () => {
    const { clock, flush } = setup({ loop: true });
    clock.setRange([4000, 6000]);
    clock.seek(5900);
    clock.play();
    flush(0);
    flush(300);
    expect(clock.time).toBe(4200);
    clock.setRange();
    flush(2000);
    expect(clock.time).toBe(5900);
  });

  it('play stops at duration when not looping', () => {
    const { clock, flush } = setup();
    clock.seek(9900);
    clock.play();
    flush(0);
    flush(300);
    expect(clock.time).toBe(10000);
    expect(clock.playing).toBe(false);
  });

  it('pause cancels the pending frame', () => {
    const { clock, cancelFrame, frames } = setup();
    clock.play();
    const pending = frames[0]?.id;
    clock.pause();
    expect(cancelFrame).toHaveBeenCalledWith(pending);
    expect(clock.playing).toBe(false);
  });

  it('onTick reports each rendered time and unsubscribes', () => {
    const { clock } = setup();
    const listener = vi.fn();
    const stop = clock.onTick(listener);
    clock.seek(1200);
    stop();
    clock.seek(1300);
    expect(listener.mock.calls).toEqual([[1200]]);
  });

  it('setRate(0.5) halves the advance per frame', () => {
    const { clock, flush } = setup();
    clock.setRate(0.5);
    clock.play();
    flush(0);
    flush(400);
    expect(clock.time).toBe(200);
  });
});
