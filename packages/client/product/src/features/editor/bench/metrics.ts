import { sortedQuantile } from '@repo/shared';

/** Type-7 quantile (see `sortedQuantile`) with `p` in percent, 0..100. */
export function percentile(sorted: readonly number[], p: number): number {
  return sortedQuantile(sorted, p / 100);
}

export interface FrameSummary {
  count: number;
  p50: number;
  p95: number;
  p99: number;
  over16: number;
  over33: number;
  meanMs: number;
}

export function summarizeFrames(deltasMs: readonly number[]): FrameSummary {
  const sorted = [...deltasMs].sort((a, b) => a - b);
  return {
    count: sorted.length,
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
    over16: sorted.filter((d) => d > 16.7).length,
    over33: sorted.filter((d) => d > 33.4).length,
    meanMs: sorted.reduce((a, b) => a + b, 0) / (sorted.length || 1),
  };
}

export interface BenchResult {
  sceneId: string;
  env: { ua: string; dpr: number; date: string };
  openTimeMs: number;
  scenarios: {
    idle: FrameSummary;
    pan: FrameSummary;
    zoom: FrameSummary;
    drag: FrameSummary;
  };
}

/** Collects rAF deltas between start() and stop(). The first delta is dropped (warm-up). */
export class FrameSampler {
  private deltas: number[] = [];
  private rafId: number | null = null;
  private last = 0;

  start(): void {
    this.deltas = [];
    this.last = 0;
    const tick = (t: number) => {
      if (this.last !== 0) this.deltas.push(t - this.last);
      this.last = t;
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stop(): FrameSummary {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    return summarizeFrames(this.deltas);
  }
}
