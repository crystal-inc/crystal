import { afterEach, expect, it, vi } from 'vitest';
import {
  RenderCoreFrameDriver,
  type RenderCoreFrameResult,
} from '../../../src/render-core/engine/RenderCoreFrameDriver';
// The real driver owns one scheduler; its host reports actual synchronous core demand.
it('composition wakes skip provider polling; animation demand outlives Full then sleeps', () => {
  let callback: FrameRequestCallback | undefined;
  let draws = 0;
  const frames = [true, true, false];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    callback = cb;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const driver = new RenderCoreFrameDriver({
    isDestroyed: () => false,
    hasPendingDirtyWork: () => false,
    renderCoreFrame: (): RenderCoreFrameResult => {
      expect(driver.consumeStateDirtySignal()).toBe(false);
      expect(driver.shouldRun(true, false)).toBe(true);
      draws++;
      return {
        rendered: true,
        partial: false,
        visualIdentity: null,
        animationDemand: frames.shift(),
      };
    },
    sampleFrameMetrics: () => null,
    noteGpuLoopEntry() {},
    takeGpuTimings: () => [],
    takeLatencySamples: () => [],
    frameMetricsCapabilities: () => {
      throw new Error('No metrics sink');
    },
  });
  driver.consumeStateDirtySignal();
  driver.requestComposition();
  for (let n = 0; n < 3; n++) {
    const cb = callback!;
    callback = undefined;
    cb(0);
  }
  expect(draws).toBe(3);
  expect(callback).toBeUndefined();
  driver.destroy();
});
afterEach(() => vi.unstubAllGlobals());
