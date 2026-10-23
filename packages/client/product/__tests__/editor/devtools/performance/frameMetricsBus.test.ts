import { describe, expect, it } from 'vitest';
import {
  registerFrameMetricsHandler,
  subscribeFrameMetrics,
} from '../../../../src/features/editor/devtools/tabs/performance/frameMetricsBus';

describe('frameMetricsBus', () => {
  /**
   * The engine's metrics sink arms per-frame sampling, interaction-cost
   * counting and the input-latency probe, which reads the drawing buffer.
   * Installing it in every dev session made ordinary canvas work pay for a
   * profiler nobody had open.
   */
  it('asks the engine to measure only while somebody is watching', () => {
    const watching: boolean[] = [];
    registerFrameMetricsHandler((on) => watching.push(on));
    expect(watching).toEqual([false]);

    const offFirst = subscribeFrameMetrics(() => {});
    const offSecond = subscribeFrameMetrics(() => {});
    expect(watching).toEqual([false, true]);
    offFirst();
    expect(watching).toEqual([false, true]);
    offSecond();
    expect(watching).toEqual([false, true, false]);

    // A newly registered engine starts in the current state.
    const offLate = subscribeFrameMetrics(() => {});
    const next: boolean[] = [];
    registerFrameMetricsHandler((on) => next.push(on));
    expect(next).toEqual([true]);
    offLate();
    expect(next).toEqual([true, false]);
    registerFrameMetricsHandler(null);
  });
});
