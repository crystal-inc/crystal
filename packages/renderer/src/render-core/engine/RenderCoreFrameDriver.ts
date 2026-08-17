import { RenderScheduler } from '../../core/RenderScheduler';
import type { FrameMetricsSnapshot } from '../readback/FrameMetricsSnapshot';
import {
  ZERO_TS_ENGINE_COUNTERS,
  ZERO_TS_ENGINE_TIMING,
  type FrameMetricsCapabilities,
  type FrameMetricsSink,
  type TsEngineCounters,
  type TsEngineTiming,
} from '../readback/renderCoreFrameMetrics';

export interface RenderCoreFrameResult {
  rendered: boolean;
  partial: boolean;
  tsEngine?: TsEngineTiming;
  tsCounters?: TsEngineCounters;
}

export interface RenderCoreFrameDriverHost {
  isDestroyed(): boolean;
  hasPendingDirtyWork(): boolean;
  renderCoreFrame(): RenderCoreFrameResult;
  sampleFrameMetrics(): FrameMetricsSnapshot | null;
  /** What the backing host's metrics measure — see `FrameMetricsCapabilities`. */
  frameMetricsCapabilities(): FrameMetricsCapabilities;
}

/** Owns live-frame cadence and metrics emission timing. */
export class RenderCoreFrameDriver {
  private readonly host: RenderCoreFrameDriverHost;
  private rafId: number | null = null;
  private stateDirtySignaled = true;
  private corePartialPending = false;
  private readonly scheduler = new RenderScheduler();
  private metricsSink: FrameMetricsSink | null = null;
  private lastMetricsTimestamp = 0;

  constructor(host: RenderCoreFrameDriverHost) {
    this.host = host;
  }

  signalStateChange(wake = true): void {
    this.stateDirtySignaled = true;
    this.scheduler.invalidate();
    if (wake) this.wake();
  }

  consumeStateDirtySignal(): boolean {
    const signaled = this.stateDirtySignaled;
    this.stateDirtySignaled = false;
    return signaled;
  }

  shouldRun(dirtyIsEmpty: boolean, hasPending: boolean): boolean {
    const shouldRun = this.scheduler.shouldRun(dirtyIsEmpty, hasPending);
    this.scheduler.consumeRender();
    return shouldRun || this.corePartialPending;
  }

  renderImmediately(): void {
    this.driveFrame();
  }

  wake(): void {
    if (this.host.isDestroyed() || this.rafId !== null) return;
    this.rafId = requestAnimationFrame(this.tick);
  }

  setMetricsSink(sink: FrameMetricsSink | null): void {
    this.metricsSink = sink;
    this.lastMetricsTimestamp = 0;
  }

  isMetricsEnabled(): boolean {
    return this.metricsSink !== null;
  }

  destroy(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private readonly tick = (): void => {
    try {
      this.driveFrame();
    } finally {
      this.rearm();
    }
  };

  private driveFrame(): void {
    const result = this.host.renderCoreFrame();
    this.corePartialPending = result.partial;
    // EVERY tick emits, rendered or not. A tick that woke the loop and produced
    // no frame is the state most worth seeing: it is what an awake-but-idle
    // canvas is made of, and emitting only on `rendered` made it invisible.
    this.emitMetrics(result);
  }

  private rearm(): void {
    const keepLooping =
      this.scheduler.shouldKeepLooping(this.host.hasPendingDirtyWork()) ||
      this.corePartialPending;
    if (keepLooping) {
      this.rafId = requestAnimationFrame(this.tick);
      return;
    }
    this.rafId = null;
    this.lastMetricsTimestamp = 0;
  }

  private emitMetrics(result: RenderCoreFrameResult): void {
    const sink = this.metricsSink;
    if (!sink) return;
    const snapshot = this.host.sampleFrameMetrics();
    if (!snapshot) return;
    const timestampMs = performance.now();
    const deltaMs = this.lastMetricsTimestamp > 0 ? timestampMs - this.lastMetricsTimestamp : 0;
    this.lastMetricsTimestamp = timestampMs;
    sink({
      snapshot,
      timestampMs,
      deltaMs,
      rendered: result.rendered,
      tsEngine: result.tsEngine ?? ZERO_TS_ENGINE_TIMING,
      tsCounters: result.tsCounters ?? ZERO_TS_ENGINE_COUNTERS,
      frameMetrics: this.host.frameMetricsCapabilities(),
    });
  }
}
