import {
  createDevWorkTimingRecorder,
  measureDevWork,
  type DevWorkTimingRecorder,
} from '@repo/shared';
import { RenderScheduler } from '../../core/RenderScheduler';
import type { FrameMetricsSnapshot } from '../readback/FrameMetricsSnapshot';
import type { GpuFrameTiming } from '../gpu';
import type { InputLatencySample, InputVisualIdentity } from '../latency';
import { drainInteractionEventCosts } from '../../interactions/interactionCost';
import {
  ZERO_TS_ENGINE_COUNTERS,
  ZERO_TS_ENGINE_TIMING,
  createWakeSourceCounter,
  drainWakeSourceCounter,
  isWakeSource,
  type FrameMetricsCapabilities,
  type FrameMetricsSink,
  type TsEngineCounters,
  type TsEngineTiming,
  type WakeAttribution,
  type WakeSource,
} from '../readback/renderCoreFrameMetrics';

export interface RenderCoreFrameResult {
  rendered: boolean;
  partial: boolean;
  animationDemand?: boolean;
  /** Exact input identity claimed by this concrete pixel frame, if any. */
  visualIdentity: InputVisualIdentity | null;
  tsEngine?: TsEngineTiming;
  tsCounters?: TsEngineCounters;
}

export interface RenderCoreFrameDriverHost {
  isDestroyed(): boolean;
  scheduleFrame?(callback: () => void): (() => void) | undefined;
  hasPendingDirtyWork(): boolean;
  renderCoreFrame(): RenderCoreFrameResult;
  sampleFrameMetrics(): FrameMetricsSnapshot | null;
  /**
   * Tell the host's GPU probe that a new animation frame began. Its fallback
   * bound closes on this timestamp; the probe deliberately does NOT schedule an
   * rAF of its own, because doing so would keep a render-on-demand loop awake —
   * the instrument perturbing exactly what it measures.
   */
  noteGpuLoopEntry(): void;
  /** Drain the GPU timings that became ready. Empty when the host has no probe. */
  takeGpuTimings(): readonly GpuFrameTiming[];
  /**
   * Close out the input-latency probe for this tick and return what resolved.
   * Must run inside the turn that rendered — the drawing buffer is not
   * preserved, so a read one task later reads black.
   */
  takeLatencySamples(
    rendered: boolean,
    tilesRerastered: number,
    visualIdentity: InputVisualIdentity | null,
  ): readonly InputLatencySample[];
  /** What the backing host's metrics measure — see `FrameMetricsCapabilities`. */
  frameMetricsCapabilities(): FrameMetricsCapabilities;
}

/** Owns live-frame cadence and metrics emission timing. */
export class RenderCoreFrameDriver {
  private readonly host: RenderCoreFrameDriverHost;
  private cancelFrame: (() => void) | null = null;
  private stateDirtySignaled = true;
  private corePartialPending = false;
  private readonly scheduler = new RenderScheduler();
  private metricsSink: FrameMetricsSink | null = null;
  private workTiming: DevWorkTimingRecorder | null = null;
  private lastMetricsTimestamp = 0;
  private lastNativeFrame = 0;
  private lastGpuFrame = 0;
  /**
   * Wake attribution, accumulated between emitted samples. Three preallocated
   * dense counters — recording a wake is one property increment, with no clock
   * reading and no allocation, which is what lets this stay on the production
   * path rather than only running while the overlay is open. The sparse
   * per-frame projection is built inside `emitMetrics`, where a sink is already
   * known to exist.
   */
  private readonly signalledCounts = createWakeSourceCounter();
  private readonly wokeCounts = createWakeSourceCounter();
  private readonly markAllCounts = createWakeSourceCounter();

  constructor(host: RenderCoreFrameDriverHost) {
    this.host = host;
  }

  /**
   * A wake source pushed a change signal.
   *
   * @param source which one — see {@link WakeSource}. Recorded under
   *   `signalled`, and additionally under `woke` when this call is what armed a
   *   new animation frame (i.e. the loop was asleep). The two are separate on
   *   purpose: a source that signals an already-running loop kept it awake, it
   *   did not wake it, and one counter cannot say both.
   * @param wake `false` signals the latch without arming the loop (the surface
   *   resize path, which drives its own frame immediately afterwards).
   */
  requestComposition(): void {
    this.scheduler.invalidate();
    this.wake('resource-push');
  }

  signalStateChange(source: WakeSource, wake = true): void {
    this.stateDirtySignaled = true;
    this.scheduler.invalidate();
    this.signalledCounts[source] += 1;
    if (wake) this.wake(source);
  }

  /**
   * A caller asked the dirty tracker for a WHOLE-SCENE resync. Recorded apart
   * from the signal counts because the two costs are not comparable: signalling
   * re-runs a diff, a full resync re-derives every node. `source` is accepted as
   * a plain string and normalized, so a caller outside this package (or one that
   * passed nothing) lands in `unattributed` rather than corrupting the record.
   */
  noteFullResync(source: string): void {
    this.markAllCounts[isWakeSource(source) ? source : 'unattributed'] += 1;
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

  /**
   * Arm the loop if it is asleep.
   *
   * @param source credited under `woke` when this call is what armed the frame.
   *   Omitted by callers that only want the arming (they have already recorded
   *   their signal).
   * @returns whether a NEW animation frame was armed. `false` means the loop was
   *   already running (or the engine is destroyed) — this call kept nothing
   *   awake that was not already awake.
   */
  wake(source?: WakeSource): boolean {
    if (this.host.isDestroyed() || this.cancelFrame !== null) return false;
    this.scheduleFrame();
    if (source) this.wokeCounts[source] += 1;
    return true;
  }

  setMetricsSink(sink: FrameMetricsSink | null, recordWork = false): void {
    this.workTiming?.dispose();
    this.workTiming = sink && recordWork ? createDevWorkTimingRecorder() : null;
    this.metricsSink = sink;
    this.lastMetricsTimestamp = 0;
    this.lastNativeFrame = 0;
    this.lastGpuFrame = 0;
    // Counting never stops, so without this the first sample after the overlay
    // opens would report the whole session's backlog as one frame's wakes.
    this.takeWakeAttribution();
  }

  isMetricsEnabled(): boolean {
    return this.metricsSink !== null;
  }

  /** Publish already-resolved asynchronous latency evidence without a paint. */
  publishLatencySamples(samples: readonly InputLatencySample[]): void {
    const sink = this.metricsSink;
    if (!sink || samples.length === 0) return;
    const snapshot = this.host.sampleFrameMetrics();
    if (!snapshot) return;
    const timestampMs = performance.now();
    const deltaMs =
      this.lastMetricsTimestamp > 0
        ? timestampMs - this.lastMetricsTimestamp
        : 0;
    this.lastMetricsTimestamp = timestampMs;
    sink({
      snapshot,
      nativeObservation: this.nativeObservation(snapshot),
      timestampMs,
      deltaMs,
      rendered: false,
      tsEngine: ZERO_TS_ENGINE_TIMING,
      tsCounters: ZERO_TS_ENGINE_COUNTERS,
      frameMetrics: this.host.frameMetricsCapabilities(),
      wake: this.takeWakeAttribution(),
      gpu: this.host.takeGpuTimings(),
      latency: samples,
      interactions: drainInteractionEventCosts(),
      workTiming: this.workTiming?.drain(),
    });
  }

  destroy(): void {
    this.workTiming?.dispose();
    this.workTiming = null;
    this.cancelFrame?.();
    this.cancelFrame = null;
  }

  private scheduleFrame(): void {
    const cancel = this.host.scheduleFrame?.(this.tick);
    if (cancel) {
      this.cancelFrame = cancel;
      return;
    }
    const frame = requestAnimationFrame(this.tick);
    this.cancelFrame = () => cancelAnimationFrame(frame);
  }

  private readonly tick = (): void => {
    this.host.noteGpuLoopEntry();
    try {
      this.driveFrame();
    } finally {
      this.rearm();
    }
  };

  private driveFrame(): void {
    const result = measureDevWork('frame.ts-and-host-submit', () =>
      this.host.renderCoreFrame(),
    );
    this.corePartialPending = result.partial;
    if (result.animationDemand)
      this.scheduler.addAnimation('canvas-animations');
    else this.scheduler.removeAnimation('canvas-animations');
    // EVERY tick emits, rendered or not. A tick that woke the loop and produced
    // no frame is the state most worth seeing: it is what an awake-but-idle
    // canvas is made of, and emitting only on `rendered` made it invisible.
    this.emitMetrics(result);
  }

  private rearm(): void {
    const keepLooping =
      this.scheduler.shouldKeepLooping(this.host.hasPendingDirtyWork()) ||
      this.corePartialPending;
    if (keepLooping && !this.host.isDestroyed()) {
      this.scheduleFrame();
      return;
    }
    this.cancelFrame = null;
    this.lastMetricsTimestamp = 0;
  }

  /** Read the three wake counters into one frame's attribution and zero them. */
  private takeWakeAttribution(): WakeAttribution {
    const signalled = drainWakeSourceCounter(this.signalledCounts);
    const woke = drainWakeSourceCounter(this.wokeCounts);
    const markAll = drainWakeSourceCounter(this.markAllCounts);
    return {
      signalled: signalled.counts,
      woke: woke.counts,
      markAll: markAll.counts,
      signalledTotal: signalled.total,
      wokeTotal: woke.total,
      markAllTotal: markAll.total,
    };
  }

  private nativeObservation(snapshot: FrameMetricsSnapshot) {
    const ordinal = snapshot.nativePresent?.presentedFrames;
    if (ordinal === undefined) return undefined;
    const core = ordinal > 0 && ordinal !== this.lastNativeFrame;
    const missed =
      core && this.lastNativeFrame > 0
        ? Math.max(0, ordinal - this.lastNativeFrame - 1)
        : 0;
    if (ordinal < this.lastNativeFrame) this.lastGpuFrame = 0;
    this.lastNativeFrame = ordinal;
    const marker = snapshot.nativeGpu;
    const gpu =
      !!marker &&
      marker.gpuMs !== null &&
      marker.frameId > 0 &&
      marker.frameId !== this.lastGpuFrame;
    if (gpu) this.lastGpuFrame = marker.frameId;
    return { core, gpu, missed };
  }

  private emitMetrics(result: RenderCoreFrameResult): void {
    const sink = this.metricsSink;
    if (!sink) return;
    const snapshot = this.host.sampleFrameMetrics();
    // Drained even when there is no snapshot to report it on. Carrying the
    // counts into the NEXT sample would attribute this tick's wakes to a frame
    // that did not run on them.
    const wake = this.takeWakeAttribution();
    if (!snapshot) return;
    const timestampMs = performance.now();
    const deltaMs =
      this.lastMetricsTimestamp > 0
        ? timestampMs - this.lastMetricsTimestamp
        : 0;
    this.lastMetricsTimestamp = timestampMs;
    sink({
      snapshot,
      nativeObservation: this.nativeObservation(snapshot),
      timestampMs,
      deltaMs,
      rendered: result.rendered,
      tsEngine: result.tsEngine ?? ZERO_TS_ENGINE_TIMING,
      tsCounters: result.tsCounters ?? ZERO_TS_ENGINE_COUNTERS,
      frameMetrics: this.host.frameMetricsCapabilities(),
      wake,
      gpu: this.host.takeGpuTimings(),
      latency: this.host.takeLatencySamples(
        result.rendered,
        snapshot.tilesRerastered,
        result.visualIdentity,
      ),
      interactions: drainInteractionEventCosts(),
      workTiming: this.workTiming?.drain(),
    });
  }
}
