import { expect, it, vi } from 'vitest';
import { RenderCoreFrameDriver } from '../../src/render-core/engine/RenderCoreFrameDriver';
import {
  FRAME_METRICS_BYTES,
  parseFrameMetrics,
} from '../../src/render-core/readback/FrameMetricsSnapshot';

it('observes native cycles and completed GPU markers independently of shell work and idle gaps', ({
  onTestFinished,
}) => {
  const raf = vi.fn((_callback: FrameRequestCallback) => 1);
  vi.stubGlobal('requestAnimationFrame', raf);
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const snapshot = parseFrameMetrics(new ArrayBuffer(FRAME_METRICS_BYTES));
  const present = (snapshot.nativePresent = {
    presentedFrames: 10,
    missedDrawables: 0,
    betweenFramesMs: 0,
    nextDrawableMs: 0,
    renderMs: 0,
    presentMs: 0,
    presentToPresentMs: 0,
  });
  let rendered = true;
  const driver = new RenderCoreFrameDriver({
    isDestroyed: () => false,
    hasPendingDirtyWork: () => false,
    renderCoreFrame: () => ({ rendered, partial: false, visualIdentity: null }),
    sampleFrameMetrics: () => snapshot,
    frameMetricsCapabilities: () => ({
      rendererCostMeasured: true,
      frameIntervalMeaning: 'commit-cadence',
    }),
    noteGpuLoopEntry() {},
    takeGpuTimings: () => [],
    takeLatencySamples: () => [],
  });
  const sink = vi.fn();
  driver.setMetricsSink(sink);
  driver.wake();
  raf.mock.lastCall![0](0);
  driver.wake();
  raf.mock.lastCall![0](0);
  rendered = false;
  snapshot.nativePresent = { ...present, presentedFrames: 13 };
  driver.renderImmediately();
  snapshot.nativeGpu = {
    frameId: 10,
    sampledFrames: 1,
    droppedSamples: 0,
    lagFrames: 3,
    gpuMs: 5,
    state: 2,
  };
  driver.renderImmediately();
  expect(sink.mock.calls.map(([frame]) => frame.nativeObservation)).toEqual([
    { core: true, gpu: false, missed: 0 },
    { core: false, gpu: false, missed: 0 },
    { core: true, gpu: false, missed: 2 },
    { core: false, gpu: true, missed: 0 },
  ]);
  driver.setMetricsSink(sink);
  driver.renderImmediately();
  expect(sink.mock.lastCall?.[0].nativeObservation).toEqual({
    core: true,
    gpu: true,
    missed: 0,
  });
  driver.destroy();
});
