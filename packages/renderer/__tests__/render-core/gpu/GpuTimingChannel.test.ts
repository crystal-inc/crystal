// packages/renderer/__tests__/render-core/gpu/GpuTimingChannel.test.ts
import { describe, expect, it, vi } from 'vitest';
import { createGpuTimingChannel } from '../../../src/render-core/gpu/GpuTimingChannel';
import { GPU_TIMING_DESCRIPTORS } from '../../../src/render-core/gpu/gpuFrameTiming';
import {
  FakeTimerQueryContext,
  GPU_DISJOINT_EXT,
  TIME_ELAPSED_EXT,
} from './_fakeTimerQueryContext';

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

describe('createGpuTimingChannel — query admission', () => {
  it('stays dormant until enabled, drops work when disabled and resumes after re-enabling', () => {
    const gl = new FakeTimerQueryContext({ autoResolve: false });
    const channel = createGpuTimingChannel({ gl });
    expect(gl.extensionRequests).toBe(0);
    channel.beginFrame();
    channel.endFrame();
    expect(gl.extensionRequests).toBe(0);
    expect(channel.isEnabled()).toBe(false);
    expect(channel.takeFrameTiming()).toBeNull();
    expect(gl.queries).toHaveLength(0);
    expect(channel.descriptor()).toBeNull();
    expect(channel.state().method).toBeNull();
    expect(channel.state().unavailableReason).toBe('disabled');

    channel.setEnabled(true);
    expect(gl.extensionRequests).toBe(1);
    expect(channel.state().timerQueryAvailable).toBe(true);
    expect(channel.descriptor()).toBe(GPU_TIMING_DESCRIPTORS['timer-query']);
    expect(channel.state().unavailableReason).toBeNull();

    channel.beginFrame();
    channel.endFrame();
    gl.resolve(0, 1_000_000);
    channel.setEnabled(false);
    expect(channel.takeFrameTiming()).toBeNull();
    expect(gl.liveQueries()).toBe(0);
    expect(channel.state().discardedSamples).toBe(0);
    channel.beginFrame();
    channel.endFrame();
    expect(gl.queries).toHaveLength(1);

    channel.setEnabled(true);
    const frameId = channel.beginFrame();
    channel.endFrame();
    gl.resolve(1, 6_000_000);
    expect(channel.takeFrameTiming()).toMatchObject({
      kind: 'measured',
      frameId,
      gpuMs: 6,
    });
  });

  it('consumes only the oldest available result and deletes each returned query', () => {
    const gl = new FakeTimerQueryContext({ autoResolve: false });
    const channel = createGpuTimingChannel({ gl, enabled: true });
    const first = channel.beginFrame();
    channel.endFrame();
    expect(channel.takeFrameTiming()).toBeNull();
    expect(channel.state().pendingQueries).toBe(1);
    const second = channel.beginFrame();
    channel.endFrame();
    const third = channel.beginFrame();
    channel.endFrame();
    expect([first, second, third]).toEqual([1, 2, 3]);
    expect(channel.currentFrameId()).toBe(3);

    gl.resolve(1, 1_000_000);
    gl.resolve(2, 2_000_000);
    expect(channel.takeFrameTiming()).toBeNull();
    gl.resolve(0, 4_500_000);
    expect(channel.takeFrameTiming()).toEqual({
      kind: 'measured',
      method: 'timer-query',
      frameId: first,
      lagFrames: 2,
      gpuMs: 4.5,
    });
    expect(channel.takeFrameTiming()).toMatchObject({
      frameId: second,
      gpuMs: 1,
    });
    expect(channel.takeFrameTiming()).toMatchObject({
      frameId: third,
      gpuMs: 2,
    });
    expect(channel.takeFrameTiming()).toBeNull();
    expect(gl.queries).toHaveLength(3);
    expect(gl.liveQueries()).toBe(0);
  });

  it('caps the in-flight queue and abandons queries the driver never answers', () => {
    const gl = new FakeTimerQueryContext({ autoResolve: false });
    const channel = createGpuTimingChannel({ gl, enabled: true });

    for (let i = 0; i < 10; i += 1) {
      channel.beginFrame();
      channel.endFrame();
    }
    expect(gl.queries.length).toBeLessThanOrEqual(6);
    expect(channel.state().skippedFrames).toBeGreaterThan(0);

    for (let i = 0; i < 40; i += 1) {
      channel.beginFrame();
      channel.endFrame();
      expect(channel.takeFrameTiming()).toBeNull();
    }
    expect(channel.state().discardedSamples).toBeGreaterThan(0);
    expect(channel.state().pendingQueries).toBeLessThanOrEqual(6);
  });

  it('uses spec enums for bare extensions and honors explicit driver enums', () => {
    const gl = new FakeTimerQueryContext();
    const request = vi.spyOn(gl, 'getExtension').mockReturnValue({});
    const begin = vi.spyOn(gl, 'beginQuery');
    const parameter = vi.spyOn(gl, 'getParameter');
    const channel = createGpuTimingChannel({ gl, enabled: true });
    const frameId = channel.beginFrame();
    channel.endFrame();

    expect(request).toHaveBeenCalledWith('EXT_disjoint_timer_query_webgl2');
    expect(begin).toHaveBeenCalledWith(TIME_ELAPSED_EXT, gl.queries[0]);
    expect(parameter).toHaveBeenCalledWith(GPU_DISJOINT_EXT);
    expect(channel.takeFrameTiming()).toMatchObject({
      kind: 'measured',
      method: 'timer-query',
      frameId,
      gpuMs: 1,
    });

    const custom = new FakeTimerQueryContext();
    vi.spyOn(custom, 'getExtension').mockReturnValue({
      TIME_ELAPSED_EXT: 123,
      GPU_DISJOINT_EXT: 456,
    });
    const customBegin = vi.spyOn(custom, 'beginQuery');
    const customParameter = vi.spyOn(custom, 'getParameter');
    channel.setContext(custom);
    const customFrame = channel.beginFrame();
    channel.endFrame();
    expect(customBegin).toHaveBeenCalledWith(123, custom.queries[0]);
    expect(customParameter).toHaveBeenCalledWith(456);
    expect(channel.takeFrameTiming()).toMatchObject({
      kind: 'measured',
      frameId: customFrame,
      gpuMs: 1,
    });
  });
});

describe('createGpuTimingChannel — disjoint', () => {
  it('discards a disjoint result once and recovers on the following frame', () => {
    const gl = new FakeTimerQueryContext({ autoResolve: false });
    const channel = createGpuTimingChannel({ gl, enabled: true });

    channel.beginFrame();
    channel.endFrame();
    expect(channel.takeFrameTiming()).toBeNull();
    expect(gl.disjointReads).toBe(2);

    gl.resolve(0, 3_000_000);
    gl.raiseDisjoint();
    expect(channel.takeFrameTiming()).toBeNull();
    expect(channel.state().disjointEvents).toBe(1);
    expect(channel.state().discardedSamples).toBe(1);
    expect(gl.liveQueries()).toBe(0);

    const recovered = channel.beginFrame();
    channel.endFrame();
    gl.resolve(1, 2_000_000);
    expect(channel.takeFrameTiming()).toMatchObject({
      frameId: recovered,
      gpuMs: 2,
    });
    expect(channel.state().disjointEvents).toBe(1);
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
  it('drops the old host queries on replacement and reports later loss and removal', () => {
    const old = new FakeTimerQueryContext({ autoResolve: false });
    const channel = createGpuTimingChannel({ gl: old, enabled: true });
    channel.beginFrame();
    channel.endFrame();

    const restored = new FakeTimerQueryContext({ autoResolve: false });
    channel.setContext(restored);
    expect(old.liveQueries()).toBe(0);
    const frameId = channel.beginFrame();
    channel.endFrame();
    restored.resolve(0, 5_000_000);
    expect(channel.takeFrameTiming()).toMatchObject({ frameId, gpuMs: 5 });

    channel.beginFrame();
    channel.endFrame();
    restored.loseContext();
    expect(channel.takeFrameTiming()).toBeNull();
    expect(channel.state().pendingQueries).toBe(0);
    expect(channel.state().unavailableReason).toBe('context-lost');

    channel.setContext(null);
    expect(channel.state().timerQueryAvailable).toBe(false);
    expect(channel.state().unavailableReason).toBe('no-context');
  });
});

describe('createGpuTimingChannel — the fallback bound', () => {
  it('produces a bound only at loop entry or next render when the extension is absent', () => {
    const gl = new FakeTimerQueryContext({ extension: false });
    const clock = fakeClock();
    const channel = createGpuTimingChannel({
      gl,
      enabled: true,
      now: clock.now,
    });
    expect(channel.descriptor()).toBe(GPU_TIMING_DESCRIPTORS['loop-bound']);
    expect(channel.descriptor()?.measured).toBe(false);
    expect(channel.state().unavailableReason).toBe('extension-missing');

    const atLoop = channel.beginFrame();
    clock.advance(3);
    channel.endFrame();
    clock.advance(9);
    expect(channel.takeFrameTiming()).toBeNull();

    channel.noteLoopEntry();
    expect(channel.takeFrameTiming()).toMatchObject({
      kind: 'bound',
      method: 'loop-bound',
      gpuMs: 9,
      frameId: atLoop,
      closedBy: 'loop-entry',
    });

    const atRender = channel.beginFrame();
    channel.endFrame();
    clock.advance(20);
    channel.beginFrame();
    expect(channel.takeFrameTiming()).toMatchObject({
      kind: 'bound',
      method: 'loop-bound',
      gpuMs: 20,
      frameId: atRender,
      closedBy: 'next-render',
    });
  });

  it('falls back to a real bound when probing the extension throws', () => {
    const gl = new FakeTimerQueryContext();
    vi.spyOn(gl, 'getExtension').mockImplementation(() => {
      throw new Error('extension unavailable');
    });
    const clock = fakeClock();
    const channel = createGpuTimingChannel({
      gl,
      enabled: true,
      now: clock.now,
    });
    expect(channel.state().unavailableReason).toBe('extension-missing');
    const frameId = channel.beginFrame();
    channel.endFrame();
    clock.advance(7);
    channel.noteLoopEntry();
    expect(channel.takeFrameTiming()).toMatchObject({
      kind: 'bound',
      frameId,
      gpuMs: 7,
    });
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
