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
  /** Wake the owning engine when asynchronous terminal evidence is queued. */
  readonly onResolutionPending?: () => void;
}

interface PendingMark {
  readonly identity: InputVisualIdentity;
  readonly inputMs: number;
  readonly gesture?: InputGesture;
  coalesced: number;
  renderedFrames: number;
  probeMs: number;
  readonly baselinePrecededInput: boolean;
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
  private onResolutionPending: (() => void) | null;

  private enabled = false;
  private sampler: SyncPixelSampler | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private pointerClient: { x: number; y: number } | null = null;
  private readonly pending = new Map<number, PendingMark>();
  private readonly timeoutHandles = new Map<
    number,
    ReturnType<typeof setTimeout>
  >();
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
    this.onResolutionPending = options.onResolutionPending ?? null;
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
    const samples = this.cancelPending('unsupported');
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

  setResolutionNotifier(notifier: (() => void) | null): void {
    this.onResolutionPending = notifier;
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
      coalesced: 1,
      renderedFrames: 0,
      probeMs: 0,
      baselinePrecededInput: this.baseline !== null,
    };
    if (this.sampler === null && !this.supportsPresentedFrames) {
      const samples = [terminal('unsupported', mark)];
      this.enqueue(samples);
      return samples;
    }

    const samples: InputLatencySample[] = [];
    if (this.pending.size >= this.maxPending) {
      const oldest = this.pending.values().next().value as
        | PendingMark
        | undefined;
      if (oldest) {
        this.pending.delete(oldest.identity.inputSeq);
        this.clearTimeoutFor(oldest.identity.inputSeq);
        samples.push(terminal('superseded', oldest));
      }
    }
    this.pending.set(identity.inputSeq, mark);
    this.scheduleTimeout(mark);
    this.enqueue(samples);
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

  /**
   * Bind one frame to the newest input and resolve every older state it replaces.
   */
  claimLatestPendingIdentity(): InputVisualIdentity | null {
    const latest = [...this.pending.values()].at(-1);
    if (!latest) return null;
    const superseded: InputLatencySample[] = [];
    for (const mark of [...this.pending.values()]) {
      if (mark === latest) continue;
      this.pending.delete(mark.identity.inputSeq);
      this.clearTimeoutFor(mark.identity.inputSeq);
      superseded.push(terminal('superseded', mark));
      latest.coalesced += mark.coalesced;
    }
    this.enqueue(superseded);
    return latest.identity;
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

  onProtocolMismatch(
    expected: InputVisualIdentity,
  ): readonly InputLatencySample[] {
    const samples: InputLatencySample[] = [];
    const expectedMark = this.takeExact(expected);
    if (expectedMark) samples.push(terminal('unsupported', expectedMark));
    for (const mark of [...this.pending.values()]) {
      this.pending.delete(mark.identity.inputSeq);
      this.clearTimeoutFor(mark.identity.inputSeq);
      samples.push(terminal('unsupported', mark));
    }
    this.supportsPresentedFrames = false;
    return this.enqueue(samples);
  }

  hasPendingIdentity(identity: InputVisualIdentity): boolean {
    return this.findExact(identity) !== undefined;
  }

  onPresentedFrame(
    presented: PresentedVisualIdentity,
    receiptAtMs: number,
  ): readonly InputLatencySample[] {
    if (!this.enabled || !this.supportsPresentedFrames)
      return NO_LATENCY_SAMPLES;
    const mark = this.takeExact(presented);
    if (!mark) return NO_LATENCY_SAMPLES;
    if (!Number.isFinite(receiptAtMs) || receiptAtMs < mark.inputMs) {
      return this.enqueue([terminal('unsupported', mark)]);
    }
    return this.enqueue([
      {
        kind: 'confirmed',
        confirmation: 'presented-frame',
        ...mark.identity,
        frameId: presented.frameId,
        nativePresentedAtMs: presented.presentedAtMs,
        receiptUpperBoundMs: receiptAtMs - mark.inputMs,
        absoluteLatencyEligible: false,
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
        this.clearTimeoutFor(mark.identity.inputSeq);
        expired.push(terminal('timed-out', mark));
      }
    }
    if (!frame.rendered) return expired;
    for (const mark of this.pending.values()) mark.renderedFrames++;

    const sampler = this.sampler;
    const surface = sampler ? this.readSurface() : null;
    if (!sampler || !surface) return expired;

    const identity = frame.visualIdentity ?? this.latestPendingIdentity();
    const mark = identity ? this.findExact(identity) : undefined;
    if (this.baseline && this.baselinePoints.length > 0) {
      const probeStarted = this.now();
      const next = samplePixelSignature(this.baselinePoints, sampler);
      const probeMs = Math.max(0, this.now() - probeStarted);
      const sampledPoints = this.baselinePoints.length;
      const changed = countChangedPoints(this.baseline, next, this.tolerance);
      this.adoptBaseline(next, surface);
      if (mark && changed > 0) {
        mark.probeMs += probeMs;
        this.pending.delete(mark.identity.inputSeq);
        this.clearTimeoutFor(mark.identity.inputSeq);
        expired.push({
          kind: 'confirmed',
          confirmation: 'pixel',
          ...mark.identity,
          inputMs: mark.inputMs,
          latencyMs: Math.max(0, frame.nowMs - mark.inputMs),
          changedPoints: changed,
          sampledPoints,
          baselinePrecededInput: mark.baselinePrecededInput,
          probeMs: mark.probeMs,
          coalesced: mark.coalesced,
          renderedFrames: mark.renderedFrames,
          tilesRerastered: frame.tilesRerastered,
          ...(mark.gesture === undefined ? {} : { gesture: mark.gesture }),
        });
      }
      return expired;
    }

    const probeStarted = this.now();
    this.rebuildBaseline(surface, sampler);
    const probeMs = Math.max(0, this.now() - probeStarted);
    if (mark) mark.probeMs += probeMs;
    return expired;
  }

  reset(): readonly InputLatencySample[] {
    const samples = this.cancelPending('unsupported');
    this.forgetBaseline();
    this.pointerClient = null;
    this.canvas = null;
    return samples;
  }

  private enqueue(samples: InputLatencySample[]): readonly InputLatencySample[] {
    if (samples.length === 0) return NO_LATENCY_SAMPLES;
    this.resolved.push(...samples);
    this.onResolutionPending?.();
    return samples;
  }

  cancelPending(
    kind: 'superseded' | 'unsupported',
  ): readonly InputLatencySample[] {
    const samples = [...this.pending.values()].map((mark) =>
      terminal(kind, mark),
    );
    for (const inputSeq of this.pending.keys()) this.clearTimeoutFor(inputSeq);
    this.pending.clear();
    return this.enqueue(samples);
  }

  private findExact(identity: InputVisualIdentity): PendingMark | undefined {
    const mark = this.pending.get(identity.inputSeq);
    return mark && sameIdentity(mark.identity, identity) ? mark : undefined;
  }

  private takeExact(identity: InputVisualIdentity): PendingMark | undefined {
    const mark = this.findExact(identity);
    if (mark) {
      this.pending.delete(mark.identity.inputSeq);
      this.clearTimeoutFor(mark.identity.inputSeq);
    }
    return mark;
  }

  private scheduleTimeout(mark: PendingMark): void {
    this.clearTimeoutFor(mark.identity.inputSeq);
    const handle = setTimeout(() => {
      const pending = this.takeExact(mark.identity);
      if (pending) this.enqueue([terminal('timed-out', pending)]);
    }, this.timeoutMs);
    this.timeoutHandles.set(mark.identity.inputSeq, handle);
  }

  private clearTimeoutFor(inputSeq: number): void {
    const handle = this.timeoutHandles.get(inputSeq);
    if (handle === undefined) return;
    clearTimeout(handle);
    this.timeoutHandles.delete(inputSeq);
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
