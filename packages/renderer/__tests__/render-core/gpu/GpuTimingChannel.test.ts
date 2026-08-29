// packages/renderer/__tests__/render-core/gpu/GpuTimingChannel.test.ts
import { describe, expect, it } from 'vitest';
import { createGpuTimingChannel } from '../../../src/render-core/gpu/GpuTimingChannel';
import { GPU_TIMING_DESCRIPTORS } from '../../../src/render-core/gpu/gpuFrameTiming';
import { FakeTimerQueryContext } from './_fakeTimerQueryContext';

/** A clock a test drives by hand. */
function fakeClock(): { now: () => number; advance: (ms: number) => void } {
  let t = 0;
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    },
  };
}

describe('createGpuTimingChannel — off by default', () => {
  it('measures nothing until it is switched on', () => {
    const gl = new FakeTimerQueryContext();
    const channel = createGpuTimingChannel({ gl });

    channel.beginFrame();
    channel.endFrame();

    expect(channel.isEnabled()).toBe(false);
    expect(channel.takeFrameTiming()).toBeNull();
    expect(gl.queries).toHaveLength(0);
    expect(channel.descriptor()).toBeNull();
    expect(channel.state().method).toBeNull();
    expect(channel.state().unavailableReason).toBe('disabled');
  });

  it('does not even ask for the extension while disabled', () => {
    const gl = new FakeTimerQueryContext();
    createGpuTimingChannel({ gl });

    expect(gl.extensionRequests).toBe(0);
  });

  it('probes the extension when enabled and reports the method', () => {
    const gl = new FakeTimerQueryContext();
    const channel = createGpuTimingChannel({ gl });

    channel.setEnabled(true);

    expect(gl.extensionRequests).toBe(1);
    expect(channel.state().timerQueryAvailable).toBe(true);
    expect(channel.descriptor()).toBe(GPU_TIMING_DESCRIPTORS['timer-query']);
    expect(channel.state().unavailableReason).toBeNull();
  });
});

describe('createGpuTimingChannel — timer queries', () => {
  it('reports GPU elapsed time in milliseconds', () => {
    const gl = new FakeTimerQueryContext({ autoResolve: false });
    const channel = createGpuTimingChannel({ gl, enabled: true });

    const frameId = channel.beginFrame();
    channel.endFrame();
    gl.resolve(0, 4_500_000); // 4.5 ms in nanoseconds

    const sample = channel.takeFrameTiming();

    expect(sample).not.toBeNull();
    expect(sample?.kind).toBe('measured');
    expect(sample?.method).toBe('timer-query');
    expect(sample?.gpuMs).toBeCloseTo(4.5, 6);
    expect(sample?.frameId).toBe(frameId);
  });

  it('attributes a late result backwards to the frame it timed', () => {
    const gl = new FakeTimerQueryContext({ autoResolve: false });
    const channel = createGpuTimingChannel({ gl, enabled: true });

    const first = channel.beginFrame();
    channel.endFrame();
    expect(channel.takeFrameTiming()).toBeNull();

    // Two more frames run before the first one's query answers.
    channel.beginFrame();
    channel.endFrame();
    channel.beginFrame();
    channel.endFrame();
    gl.resolve(0, 8_000_000);

    const sample = channel.takeFrameTiming();

    expect(sample?.frameId).toBe(first);
    expect(sample?.frameId).not.toBe(channel.currentFrameId());
    expect(sample?.lagFrames).toBe(2);
  });

  it('drains one sample per call, oldest first', () => {
    const gl = new FakeTimerQueryContext({ autoResolve: false });
    const channel = createGpuTimingChannel({ gl, enabled: true });

    const first = channel.beginFrame();
    channel.endFrame();
    const second = channel.beginFrame();
    channel.endFrame();
    gl.resolve(0, 1_000_000);
    gl.resolve(1, 2_000_000);

    expect(channel.takeFrameTiming()?.frameId).toBe(first);
    expect(channel.takeFrameTiming()?.frameId).toBe(second);
    expect(channel.takeFrameTiming()).toBeNull();
  });

  it('holds back a result that is not available yet', () => {
    const gl = new FakeTimerQueryContext({ autoResolve: false });
    const channel = createGpuTimingChannel({ gl, enabled: true });

    channel.beginFrame();
    channel.endFrame();

    expect(channel.takeFrameTiming()).toBeNull();
    expect(channel.state().pendingQueries).toBe(1);
  });

  it('deletes every query it reads back', () => {
    const gl = new FakeTimerQueryContext();
    const channel = createGpuTimingChannel({ gl, enabled: true });

    for (let i = 0; i < 3; i += 1) {
      channel.beginFrame();
      channel.endFrame();
      channel.takeFrameTiming();
    }

    expect(gl.queries).toHaveLength(3);
    expect(gl.liveQueries()).toBe(0);
  });

  it('stops issuing queries once too many are in flight', () => {
    const gl = new FakeTimerQueryContext({ autoResolve: false });
    const channel = createGpuTimingChannel({ gl, enabled: true });

    for (let i = 0; i < 10; i += 1) {
      channel.beginFrame();
      channel.endFrame();
    }

    expect(gl.queries.length).toBeLessThanOrEqual(6);
    expect(channel.state().skippedFrames).toBeGreaterThan(0);
  });

  it('abandons a query the driver never answers', () => {
    const gl = new FakeTimerQueryContext({ autoResolve: false });
    const channel = createGpuTimingChannel({ gl, enabled: true });

    channel.beginFrame();
    channel.endFrame();
    for (let i = 0; i < 40; i += 1) {
      channel.beginFrame();
      channel.endFrame();
      channel.takeFrameTiming();
    }

    expect(channel.state().discardedSamples).toBeGreaterThan(0);
    expect(channel.state().pendingQueries).toBeLessThanOrEqual(6);
  });
});

describe('createGpuTimingChannel — disjoint', () => {
  it('discards every in-flight result and counts the event', () => {
    const gl = new FakeTimerQueryContext({ autoResolve: false });
    const channel = createGpuTimingChannel({ gl, enabled: true });

    channel.beginFrame();
    channel.endFrame();
    gl.resolve(0, 3_000_000);

    gl.raiseDisjoint();

    expect(channel.takeFrameTiming()).toBeNull();
    expect(channel.state().disjointEvents).toBe(1);
    expect(channel.state().discardedSamples).toBe(1);
    expect(gl.liveQueries()).toBe(0);
  });

  it('drops the query that is open when the disjoint is observed', () => {
    const gl = new FakeTimerQueryContext({ autoResolve: false });
    const channel = createGpuTimingChannel({ gl, enabled: true });

    channel.beginFrame();
    gl.raiseDisjoint();
    // The next frame's begin is where the disjoint is read, and the query the
    // unfinished frame left open must not survive it.
    channel.beginFrame();
    channel.endFrame();

    expect(channel.state().disjointEvents).toBe(1);
    expect(gl.queries[0]!.deleted).toBe(true);
  });

  it('reads the disjoint flag once per frame, since reading clears it', () => {
    const gl = new FakeTimerQueryContext({ autoResolve: false });
    const channel = createGpuTimingChannel({ gl, enabled: true });

    channel.beginFrame();
    channel.endFrame();
    channel.takeFrameTiming();

    // One read at `beginFrame`, one at `takeFrameTiming` — both belong to the
    // channel, which is the point: nothing else in the process may read it.
    expect(gl.disjointReads).toBe(2);
  });

  it('recovers on the frame after the disjoint', () => {
    const gl = new FakeTimerQueryContext({ autoResolve: false });
    const channel = createGpuTimingChannel({ gl, enabled: true });

    channel.beginFrame();
    channel.endFrame();
    gl.raiseDisjoint();
    expect(channel.takeFrameTiming()).toBeNull();

    const recovered = channel.beginFrame();
    channel.endFrame();
    const index = gl.queries.length - 1;
    gl.resolve(index, 2_000_000);

    const sample = channel.takeFrameTiming();
    expect(sample?.frameId).toBe(recovered);
    expect(sample?.gpuMs).toBeCloseTo(2, 6);
    expect(channel.state().disjointEvents).toBe(1);
  });

  it('treats a context that cannot answer the flag as disjoint', () => {
    const gl = new FakeTimerQueryContext({ autoResolve: false });
    const throwing = Object.create(gl) as FakeTimerQueryContext;
    Object.defineProperty(throwing, 'getParameter', {
      value: () => {
        throw new Error('context is unhappy');
      },
    });
    const channel = createGpuTimingChannel({ gl: throwing, enabled: true });

    channel.beginFrame();
    channel.endFrame();

    expect(channel.state().disjointEvents).toBeGreaterThan(0);
  });
});

describe('createGpuTimingChannel — context loss', () => {
  it('drops in-flight queries when the context is lost', () => {
    const gl = new FakeTimerQueryContext({ autoResolve: false });
    const channel = createGpuTimingChannel({ gl, enabled: true });

    channel.beginFrame();
    channel.endFrame();
    gl.loseContext();

    expect(channel.takeFrameTiming()).toBeNull();
    expect(channel.state().pendingQueries).toBe(0);
    expect(channel.state().unavailableReason).toBe('context-lost');
  });

  it('re-probes and starts clean on a restored context', () => {
    const lost = new FakeTimerQueryContext({ autoResolve: false });
    const channel = createGpuTimingChannel({ gl: lost, enabled: true });
    channel.beginFrame();
    channel.endFrame();

    const restored = new FakeTimerQueryContext({ autoResolve: false });
    channel.setContext(restored);

    const frameId = channel.beginFrame();
    channel.endFrame();
    restored.resolve(0, 5_000_000);

    const sample = channel.takeFrameTiming();
    expect(sample?.frameId).toBe(frameId);
    expect(sample?.gpuMs).toBeCloseTo(5, 6);
  });

  it('reports no-context and measures nothing after the context is dropped', () => {
    const gl = new FakeTimerQueryContext();
    const channel = createGpuTimingChannel({ gl, enabled: true });

    channel.setContext(null);

    expect(channel.state().timerQueryAvailable).toBe(false);
    expect(channel.state().unavailableReason).toBe('no-context');
  });
});

describe('createGpuTimingChannel — the fallback bound', () => {
  it('bounds the frame from submit-return to the next loop entry', () => {
    const gl = new FakeTimerQueryContext({ extension: false });
    const clock = fakeClock();
    const channel = createGpuTimingChannel({
      gl,
      enabled: true,
      now: clock.now,
    });

    const frameId = channel.beginFrame();
    clock.advance(3); // the render call itself
    channel.endFrame(); // submit returns here
    clock.advance(9); // GPU + compositor + idle
    channel.noteLoopEntry();

    const sample = channel.takeFrameTiming();

    expect(sample?.kind).toBe('bound');
    expect(sample?.method).toBe('loop-bound');
    expect(sample?.gpuMs).toBeCloseTo(9, 6);
    expect(sample?.frameId).toBe(frameId);
    expect(sample && sample.kind === 'bound' && sample.closedBy).toBe(
      'loop-entry',
    );
  });

  it('is labelled a bound, never a measurement', () => {
    const gl = new FakeTimerQueryContext({ extension: false });
    const channel = createGpuTimingChannel({ gl, enabled: true });

    expect(channel.descriptor()).toBe(GPU_TIMING_DESCRIPTORS['loop-bound']);
    expect(channel.descriptor()?.measured).toBe(false);
    expect(channel.state().unavailableReason).toBe('extension-missing');
  });

  it('closes a bound at the next render when no loop entry is reported, and says so', () => {
    const gl = new FakeTimerQueryContext({ extension: false });
    const clock = fakeClock();
    const channel = createGpuTimingChannel({
      gl,
      enabled: true,
      now: clock.now,
    });

    const first = channel.beginFrame();
    channel.endFrame();
    clock.advance(20);
    channel.beginFrame();

    const sample = channel.takeFrameTiming();

    expect(sample?.frameId).toBe(first);
    expect(sample?.gpuMs).toBeCloseTo(20, 6);
    expect(sample && sample.kind === 'bound' && sample.closedBy).toBe(
      'next-render',
    );
  });

  it('never schedules work of its own to close the bound', () => {
    // The bound must not be closed by a timer or a rAF the channel registers
    // itself: that would keep a render-on-demand loop awake and change the
    // measurement. With no report from the caller, nothing is ready.
    const gl = new FakeTimerQueryContext({ extension: false });
    const channel = createGpuTimingChannel({ gl, enabled: true });

    channel.beginFrame();
    channel.endFrame();

    expect(channel.takeFrameTiming()).toBeNull();
  });

  it('discards a bound whose clock ran backwards', () => {
    const gl = new FakeTimerQueryContext({ extension: false });
    let t = 100;
    const channel = createGpuTimingChannel({
      gl,
      enabled: true,
      now: () => t,
    });

    channel.beginFrame();
    channel.endFrame();
    t = 90;
    channel.noteLoopEntry();

    expect(channel.takeFrameTiming()).toBeNull();
    expect(channel.state().discardedSamples).toBe(1);
  });
});

describe('createGpuTimingChannel — lifecycle', () => {
  it('drops everything when switched off and stays quiet', () => {
    const gl = new FakeTimerQueryContext({ autoResolve: false });
    const channel = createGpuTimingChannel({ gl, enabled: true });

    channel.beginFrame();
    channel.endFrame();
    gl.resolve(0, 1_000_000);
    channel.setEnabled(false);

    expect(channel.takeFrameTiming()).toBeNull();
    expect(gl.liveQueries()).toBe(0);
    // Turning it off is not a measurement failure.
    expect(channel.state().discardedSamples).toBe(0);

    channel.beginFrame();
    channel.endFrame();
    expect(gl.queries).toHaveLength(1);
  });

  it('measures again after being switched back on', () => {
    const gl = new FakeTimerQueryContext({ autoResolve: false });
    const channel = createGpuTimingChannel({ gl });

    channel.setEnabled(true);
    const frameId = channel.beginFrame();
    channel.endFrame();
    gl.resolve(0, 6_000_000);

    expect(channel.takeFrameTiming()?.frameId).toBe(frameId);
  });

  it('releases its queries on dispose and answers nothing afterwards', () => {
    const gl = new FakeTimerQueryContext({ autoResolve: false });
    const channel = createGpuTimingChannel({ gl, enabled: true });

    channel.beginFrame();
    channel.endFrame();
    channel.dispose();

    expect(gl.liveQueries()).toBe(0);
    expect(channel.takeFrameTiming()).toBeNull();
    channel.beginFrame();
    channel.endFrame();
    expect(gl.queries).toHaveLength(1);
  });

  it('assigns a monotonic id to every rendered frame', () => {
    const channel = createGpuTimingChannel({
      gl: new FakeTimerQueryContext(),
      enabled: true,
    });

    const ids = [
      channel.beginFrame(),
      channel.beginFrame(),
      channel.beginFrame(),
    ];

    expect(ids).toEqual([1, 2, 3]);
    expect(channel.currentFrameId()).toBe(3);
  });

  it('works with no context at all, reporting a bound', () => {
    const clock = fakeClock();
    const channel = createGpuTimingChannel({ enabled: true, now: clock.now });

    channel.beginFrame();
    channel.endFrame();
    clock.advance(7);
    channel.noteLoopEntry();

    const sample = channel.takeFrameTiming();
    expect(sample?.kind).toBe('bound');
    expect(sample?.gpuMs).toBeCloseTo(7, 6);
  });
});
