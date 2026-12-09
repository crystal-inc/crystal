/**
 * The GPU block appended to a `read_frame_metrics` reply.
 *
 * The claim under test is the one the whole native-honesty thread turns on:
 * absence is not zero. A target that cannot bracket a command buffer, and one
 * that can but has not finished a bracket yet, must both be distinguishable from
 * a GPU that spent no time — which is what a bare `0 ms` would say.
 */
import { describe, expect, it } from 'vitest';
import {
  GPU_TIMING_MEASURED,
  GPU_TIMING_UNSUPPORTED,
  GPU_TIMING_WARMING_UP,
  NATIVE_GPU_METRICS_BYTES,
  NATIVE_GPU_METRICS_MAGIC,
  nativeGpuFrameTiming,
  parseNativeGpuMetrics,
} from '../../src/host/render-core/nativeGpuMetrics';

/** Build a reply: `sharedBytes` of shared layout, then the GPU block. */
function replyWithBlock(
  sharedBytes: number,
  fields: {
    state: number;
    gpuUs?: number;
    frameId?: number;
    lagFrames?: number;
    sampledFrames?: number;
    droppedSamples?: number;
  },
): ArrayBuffer {
  const buf = new ArrayBuffer(sharedBytes + NATIVE_GPU_METRICS_BYTES);
  const view = new DataView(buf, sharedBytes, NATIVE_GPU_METRICS_BYTES);
  view.setUint32(0, NATIVE_GPU_METRICS_MAGIC, true);
  view.setUint32(4, fields.state, true);
  view.setUint32(8, fields.gpuUs ?? 0, true);
  view.setUint32(12, fields.frameId ?? 0, true);
  view.setUint32(16, fields.lagFrames ?? 0, true);
  view.setUint32(20, fields.sampledFrames ?? 0, true);
  view.setUint32(24, fields.droppedSamples ?? 0, true);
  return buf;
}

describe('parseNativeGpuMetrics', () => {
  it('decodes a measured frame into milliseconds', () => {
    const block = parseNativeGpuMetrics(
      replyWithBlock(304, {
        state: GPU_TIMING_MEASURED,
        gpuUs: 4_250,
        frameId: 91,
        lagFrames: 2,
        sampledFrames: 88,
      }),
      304,
    );

    expect(block).toEqual({
      state: GPU_TIMING_MEASURED,
      gpuMs: 4.25,
      frameId: 91,
      lagFrames: 2,
      sampledFrames: 88,
      droppedSamples: 0,
    });
  });

  it('reports no number at all for a target that cannot be timed', () => {
    const block = parseNativeGpuMetrics(
      replyWithBlock(304, { state: GPU_TIMING_UNSUPPORTED, gpuUs: 0 }),
      304,
    );

    // Not `0` — that would read as a GPU which cost nothing.
    expect(block?.gpuMs).toBeNull();
    expect(block?.state).toBe(GPU_TIMING_UNSUPPORTED);
  });

  it('reports no number while it is still warming up', () => {
    const block = parseNativeGpuMetrics(
      replyWithBlock(304, { state: GPU_TIMING_WARMING_UP }),
      304,
    );

    expect(block?.gpuMs).toBeNull();
  });

  it('finds the block by magic when the shared layout has moved under it', () => {
    // The failure this guards: a positional reader decoding somebody else's
    // counters as a frame time after the shared block grows.
    const buf = replyWithBlock(320, {
      state: GPU_TIMING_MEASURED,
      gpuUs: 1_000,
      frameId: 7,
    });

    expect(parseNativeGpuMetrics(buf, 304)?.frameId).toBe(7);
  });

  it('returns null when the reply carries no block', () => {
    expect(parseNativeGpuMetrics(new ArrayBuffer(304), 304)).toBeNull();
  });
});

describe('nativeGpuFrameTiming', () => {
  it('projects a measurement onto the shape the web host also produces', () => {
    const block = parseNativeGpuMetrics(
      replyWithBlock(304, {
        state: GPU_TIMING_MEASURED,
        gpuUs: 2_000,
        frameId: 12,
        lagFrames: 1,
      }),
      304,
    );

    expect(nativeGpuFrameTiming(block)).toEqual({
      kind: 'measured',
      method: 'metal-command-buffer',
      frameId: 12,
      lagFrames: 1,
      gpuMs: 2,
    });
  });

  it('projects nothing when there is no measurement to project', () => {
    const warming = parseNativeGpuMetrics(
      replyWithBlock(304, { state: GPU_TIMING_WARMING_UP }),
      304,
    );

    expect(nativeGpuFrameTiming(warming)).toBeNull();
    expect(nativeGpuFrameTiming(null)).toBeNull();
  });
});
