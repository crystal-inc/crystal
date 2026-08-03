import { RenderScheduler } from '../../core/RenderScheduler';
import type { FrameMetricsSnapshot } from '../readback/FrameMetricsSnapshot';
import { ZERO_TS_ENGINE_TIMING, type FrameMetricsSink, type TsEngineTiming } from '../readback/renderCoreFrameMetrics';
import type { ExportStep } from '../readback/ExportChannel';

export interface RenderCoreFrameResult {
  rendered: boolean;
  partial: boolean;
  tsEngine?: TsEngineTiming;
}

export interface RenderCoreFrameDriverHost {
  isDestroyed(): boolean;
  hasPendingDirtyWork(): boolean;
  renderCoreFrame(): RenderCoreFrameResult;
  sampleFrameMetrics(): FrameMetricsSnapshot | null;
}

/** Owns live-frame cadence, export stepping, and metrics emission timing. */
export class RenderCoreFrameDriver {
  private rafId: number | null = null;
  private stateDirtySignaled = true;
  private corePartialPending = false;
  private readonly exportStepQueue: ExportStep[] = [];
  private readonly scheduler = new RenderScheduler();
  private metricsSink: FrameMetricsSink | null = null;
  private lastMetricsTimestamp = 0;

  constructor(private readonly host: RenderCoreFrameDriverHost) {}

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

  readonly scheduleExportStep = (step: ExportStep): void => {
    if (this.host.isDestroyed()) {
      step.abandon();
      return;
    }
    this.exportStepQueue.push(step);
    this.wake();
  };

  setMetricsSink(sink: FrameMetricsSink | null): void {
    this.metricsSink = sink;
    this.lastMetricsTimestamp = 0;
  }

  isMetricsEnabled(): boolean {
    return this.metricsSink !== null;
  }

  destroy(afterExportsAbandoned: () => void): void {
    for (const step of this.exportStepQueue.splice(0)) step.abandon();
    afterExportsAbandoned();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private readonly tick = (): void => {
    try {
      this.driveFrame();
      this.exportStepQueue.shift()?.run();
    } finally {
      this.rearm();
    }
  };

  private driveFrame(): void {
    const result = this.host.renderCoreFrame();
    this.corePartialPending = result.partial;
    if (result.rendered) {
      this.emitMetrics(result.tsEngine ?? ZERO_TS_ENGINE_TIMING);
    }
  }

  private rearm(): void {
    const keepLooping =
      this.scheduler.shouldKeepLooping(this.host.hasPendingDirtyWork()) ||
      this.corePartialPending ||
      this.exportStepQueue.length > 0;
    if (keepLooping) {
      this.rafId = requestAnimationFrame(this.tick);
      return;
    }
    this.rafId = null;
    this.lastMetricsTimestamp = 0;
  }

  private emitMetrics(tsEngine: TsEngineTiming): void {
    const sink = this.metricsSink;
    if (!sink) return;
    const snapshot = this.host.sampleFrameMetrics();
    if (!snapshot) return;
    const timestampMs = performance.now();
    const deltaMs = this.lastMetricsTimestamp > 0 ? timestampMs - this.lastMetricsTimestamp : 0;
    this.lastMetricsTimestamp = timestampMs;
    sink({ snapshot, timestampMs, deltaMs, tsEngine });
  }
}
