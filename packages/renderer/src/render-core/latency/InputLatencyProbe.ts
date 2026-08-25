import {
  DEFAULT_PIXEL_LATTICE,
  NO_LATENCY_SAMPLES,
  buildPixelLattice,
  countChangedPoints,
  samplePixelSignature,
  type InputGesture,
  type InputLatencySample,
  type InputVisualIdentity,
  type PixelLatticeOptions,
  type PixelPoint,
  type PixelSignature,
  type PresentedVisualIdentity,
  type SurfaceSize,
  type SyncPixelSampler,
} from './inputLatency';

export interface LatencyFrameInput {
  readonly rendered: boolean;
  readonly tilesRerastered: number;
  readonly nowMs: number;
  /** Identity committed into this exact rendered frame. */
  readonly visualIdentity?: InputVisualIdentity;
}

export interface InputLatencyProbeOptions {
  readonly now?: () => number;
  readonly timeoutMs?: number;
  readonly maxPending?: number;
  readonly lattice?: PixelLatticeOptions;
  readonly tolerance?: number;
  readonly pointerRebuildPx?: number;
  /** True only when exact post-end_frame identities can be delivered. */
  readonly supportsPresentedFrames?: boolean;
}

interface PendingMark {
  readonly identity: InputVisualIdentity;
  readonly inputMs: number;
  readonly gesture?: InputGesture;
}

const DEFAULT_TIMEOUT_MS = 2_000;
const DEFAULT_MAX_PENDING = 64;
const DEFAULT_POINTER_REBUILD_PX = 48;

function sameIdentity(
  left: InputVisualIdentity,
  right: InputVisualIdentity,
): boolean {
  return (
    left.inputSeq === right.inputSeq &&
    left.sceneRevision === right.sceneRevision &&
    left.viewportRevision === right.viewportRevision
  );
}

function terminal(
  kind: 'superseded' | 'unpainted' | 'timed-out' | 'unsupported',
  mark: PendingMark,
): InputLatencySample {
  return {
    kind,
    ...mark.identity,
    ...(mark.gesture === undefined ? {} : { gesture: mark.gesture }),
  };
}

/**
 * Resolves input latency only from an explicitly corresponding visual update.
 * Pixel change and native presentation are deliberately separate confirmation
 * strengths; neither timestamp proximity nor a render fingerprint selects an
 * input.
 */
export class InputLatencyProbe {
  private readonly now: () => number;
  private readonly timeoutMs: number;
  private readonly maxPending: number;
  private readonly lattice: PixelLatticeOptions;
  private readonly tolerance: number;
  private readonly pointerRebuildPx: number;
  private supportsPresentedFrames: boolean;

  private enabled = false;
  private sampler: SyncPixelSampler | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private pointerClient: { x: number; y: number } | null = null;
  private readonly pending = new Map<number, PendingMark>();
  private resolved: InputLatencySample[] = [];

  private baseline: PixelSignature | null = null;
  private baselinePoints: readonly PixelPoint[] = [];
  private baselinePointer: PixelPoint | null = null;
  private baselineSurface: SurfaceSize | null = null;

  constructor(options: InputLatencyProbeOptions = {}) {
    this.now = options.now ?? (() => performance.now());
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxPending = options.maxPending ?? DEFAULT_MAX_PENDING;
    this.lattice = options.lattice ?? DEFAULT_PIXEL_LATTICE;
    this.tolerance = options.tolerance ?? 0;
    this.pointerRebuildPx =
      options.pointerRebuildPx ?? DEFAULT_POINTER_REBUILD_PX;
    this.supportsPresentedFrames = options.supportsPresentedFrames ?? false;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(enabled: boolean): readonly InputLatencySample[] {
    if (enabled === this.enabled) return NO_LATENCY_SAMPLES;
    this.enabled = enabled;
    if (enabled) {
      this.resolved = [];
      this.forgetBaseline();
      return NO_LATENCY_SAMPLES;
    }
    const samples = [...this.pending.values()].map((mark) =>
      terminal('superseded', mark),
    );
    this.pending.clear();
    this.resolved = [];
    this.forgetBaseline();
    this.pointerClient = null;
    return samples;
  }

  setPixelSampler(sampler: SyncPixelSampler | null): void {
    this.sampler = sampler;
    this.forgetBaseline();
  }

  hasPixelSampler(): boolean {
    return this.sampler !== null;
  }

  setPresentedFrameSupported(supported: boolean): void {
    this.supportsPresentedFrames = supported;
  }

  markInput(
    identity: InputVisualIdentity | null,
    atMs: number,
    clientX: number,
    clientY: number,
    canvas: HTMLCanvasElement,
    gesture?: InputGesture,
  ): readonly InputLatencySample[] {
    if (!this.enabled) return NO_LATENCY_SAMPLES;
    this.canvas = canvas;
    this.pointerClient = { x: clientX, y: clientY };
    if (identity === null) return NO_LATENCY_SAMPLES;
    const mark: PendingMark = {
      identity,
      inputMs: atMs,
      ...(gesture === undefined ? {} : { gesture }),
    };
    if (this.sampler === null && !this.supportsPresentedFrames) {
      const samples = [terminal('unsupported', mark)];
      this.resolved.push(...samples);
      return samples;
    }

    const samples: InputLatencySample[] = [];
    if (this.pending.size >= this.maxPending) {
      const oldest = this.pending.values().next().value as
        | PendingMark
        | undefined;
      if (oldest) {
        this.pending.delete(oldest.identity.inputSeq);
        samples.push(terminal('superseded', oldest));
      }
    }
    this.pending.set(identity.inputSeq, mark);
    this.resolved.push(...samples);
    return samples;
  }

  /** Terminal results produced on the input/transport path since last frame. */
  takeResolvedSamples(): readonly InputLatencySample[] {
    if (this.resolved.length === 0) return NO_LATENCY_SAMPLES;
    const samples = this.resolved;
    this.resolved = [];
    return samples;
  }

  /** Latest input identity available to the frame-commit owner. */
  latestPendingIdentity(): InputVisualIdentity | null {
    return [...this.pending.values()].at(-1)?.identity ?? null;
  }

  onSuperseded(identity: InputVisualIdentity): readonly InputLatencySample[] {
    const mark = this.takeExact(identity);
    return mark
      ? this.enqueue([terminal('superseded', mark)])
      : NO_LATENCY_SAMPLES;
  }

  onCommit(
    identity: InputVisualIdentity,
    visualWork: boolean,
  ): readonly InputLatencySample[] {
    if (visualWork) return NO_LATENCY_SAMPLES;
    const mark = this.takeExact(identity);
    return mark ? this.enqueue([terminal('unpainted', mark)]) : NO_LATENCY_SAMPLES;
  }

  onUnsupported(identity: InputVisualIdentity): readonly InputLatencySample[] {
    const mark = this.takeExact(identity);
    return mark
      ? this.enqueue([terminal('unsupported', mark)])
      : NO_LATENCY_SAMPLES;
  }

  onPresentedFrame(
    presented: PresentedVisualIdentity,
  ): readonly InputLatencySample[] {
    if (!this.enabled || !this.supportsPresentedFrames)
      return NO_LATENCY_SAMPLES;
    const mark = this.takeExact(presented);
    if (!mark) return NO_LATENCY_SAMPLES;
    return this.enqueue([
      {
        kind: 'confirmed',
        confirmation: 'presented-frame',
        ...mark.identity,
        frameId: presented.frameId,
        latencyMs: Math.max(0, presented.presentedAtMs - mark.inputMs),
        ...(mark.gesture === undefined ? {} : { gesture: mark.gesture }),
      },
    ]);
  }

  onFrame(frame: LatencyFrameInput): readonly InputLatencySample[] {
    if (!this.enabled) return NO_LATENCY_SAMPLES;
    const expired: InputLatencySample[] = [...this.takeResolvedSamples()];
    for (const mark of [...this.pending.values()]) {
      if (frame.nowMs - mark.inputMs > this.timeoutMs) {
        this.pending.delete(mark.identity.inputSeq);
        expired.push(terminal('timed-out', mark));
      }
    }
    if (!frame.rendered) return expired;

    const sampler = this.sampler;
    const surface = sampler ? this.readSurface() : null;
    if (!sampler || !surface) return expired;

    const identity = frame.visualIdentity ?? this.latestPendingIdentity();
    const mark = identity ? this.findExact(identity) : undefined;
    if (this.baseline && this.baselinePoints.length > 0) {
      const next = samplePixelSignature(this.baselinePoints, sampler);
      const sampledPoints = this.baselinePoints.length;
      const changed = countChangedPoints(this.baseline, next, this.tolerance);
      this.adoptBaseline(next, surface);
      if (mark && changed > 0) {
        this.pending.delete(mark.identity.inputSeq);
        expired.push({
          kind: 'confirmed',
          confirmation: 'pixel',
          ...mark.identity,
          latencyMs: Math.max(0, frame.nowMs - mark.inputMs),
          changedPoints: changed,
          sampledPoints,
          ...(mark.gesture === undefined ? {} : { gesture: mark.gesture }),
        });
      }
      return expired;
    }

    this.rebuildBaseline(surface, sampler);
    return expired;
  }

  reset(): readonly InputLatencySample[] {
    const samples = [...this.pending.values()].map((mark) =>
      terminal('superseded', mark),
    );
    this.pending.clear();
    this.resolved = [];
    this.forgetBaseline();
    this.pointerClient = null;
    this.canvas = null;
    return samples;
  }

  private enqueue(samples: InputLatencySample[]): readonly InputLatencySample[] {
    this.resolved.push(...samples);
    return samples;
  }

  private findExact(identity: InputVisualIdentity): PendingMark | undefined {
    const mark = this.pending.get(identity.inputSeq);
    return mark && sameIdentity(mark.identity, identity) ? mark : undefined;
  }

  private takeExact(identity: InputVisualIdentity): PendingMark | undefined {
    const mark = this.findExact(identity);
    if (mark) this.pending.delete(mark.identity.inputSeq);
    return mark;
  }

  private readSurface(): SurfaceSize | null {
    const canvas = this.canvas;
    if (!canvas || canvas.width <= 0 || canvas.height <= 0) return null;
    return { width: canvas.width, height: canvas.height };
  }

  private pointerDevice(surface: SurfaceSize): PixelPoint | null {
    const canvas = this.canvas;
    const client = this.pointerClient;
    if (!canvas || !client) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: ((client.x - rect.left) * surface.width) / rect.width,
      y: ((client.y - rect.top) * surface.height) / rect.height,
    };
  }

  private rebuildBaseline(
    surface: SurfaceSize,
    sampler: SyncPixelSampler,
  ): void {
    const pointer = this.pointerDevice(surface);
    this.baselinePoints = buildPixelLattice(surface, pointer, this.lattice);
    this.baselinePointer = pointer;
    this.baselineSurface = surface;
    this.baseline =
      this.baselinePoints.length > 0
        ? samplePixelSignature(this.baselinePoints, sampler)
        : null;
  }

  private adoptBaseline(signature: PixelSignature, surface: SurfaceSize): void {
    const resized =
      this.baselineSurface === null ||
      this.baselineSurface.width !== surface.width ||
      this.baselineSurface.height !== surface.height;
    const pointer = this.pointerDevice(surface);
    const wandered =
      pointer !== null &&
      this.baselinePointer !== null &&
      Math.hypot(
        pointer.x - this.baselinePointer.x,
        pointer.y - this.baselinePointer.y,
      ) > this.pointerRebuildPx;
    if (resized || wandered) {
      this.forgetBaseline();
      return;
    }
    this.baseline = signature;
    this.baselineSurface = surface;
  }

  private forgetBaseline(): void {
    this.baseline = null;
    this.baselinePoints = [];
    this.baselinePointer = null;
    this.baselineSurface = null;
  }
}
