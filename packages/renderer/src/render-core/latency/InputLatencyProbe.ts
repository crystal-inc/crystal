// packages/renderer/src/render-core/latency/InputLatencyProbe.ts
//
// The stateful half of input→paint: it holds the marks that real pointer input
// left, the last read of the confirmation lattice, and the rule that turns the
// two into a measurement.
//
// The method is the one `FlipGateSpikeScreen` proved and this module now owns
// alone: mark the INPUT, then wait for a paint whose PIXELS differ from the
// pixels the surface held before it. Two things the spike also got right and
// are preserved here as contract rather than as coincidence:
//
//   1. The window closes on a CHANGED PIXEL, not on a frame boundary. A frame
//      the loop ran is not a frame the eye received.
//   2. The window excludes the ACTION QUEUE and the PERSISTENCE FLUSH. The
//      spike arranged that by writing through `ephemeralLive` rather than
//      `doc.atomic`; here it falls out of WHERE the mark is taken and WHEN it
//      resolves. The three measured gestures all render from the synchronous
//      ephemeral/preview path — presence and viewport writes that wake the loop
//      in the same task — and the measurement closes on the first paint that
//      shows them. The `doc.atomic` a drag commits on pointer-up runs behind
//      the action queue and lands in IndexedDB afterwards; it changes no pixel
//      the user is waiting on, and no sample waits for it.
//
// Cost when disarmed is one boolean test on the input path: no clock read, no
// allocation, no layout read. Everything that touches the DOM (the bounding
// rect) or the GPU (the read-backs) happens at FRAME time, inside a tick that
// was already running, and only while armed.

import {
  DEFAULT_PIXEL_LATTICE,
  NO_LATENCY_SAMPLES,
  buildPixelLattice,
  countChangedPoints,
  samplePixelSignature,
  type InputGesture,
  type InputLatencySample,
  type PixelLatticeOptions,
  type PixelPoint,
  type PixelSignature,
  type SurfaceSize,
  type SyncPixelSampler,
  type UnconfirmedReason,
} from './inputLatency';

/** What the probe needs to know about a completed tick of the drive loop. */
export interface LatencyFrameInput {
  /**
   * Did this tick actually produce a frame? A tick that woke and rendered
   * nothing cannot have changed a pixel, and reading the surface after one
   * would read a buffer the browser has already cleared.
   */
  readonly rendered: boolean;
  /** render-core's own claim: tiles it re-rasterized on this frame. */
  readonly tilesRerastered: number;
  /** The tick's timestamp on the `performance.now()` clock. */
  readonly nowMs: number;
}

/** How the probe behaves. Every field has a default; tests override them. */
export interface InputLatencyProbeOptions {
  /** Clock. Injected so the probe is testable without a browser. */
  readonly now?: () => number;
  /**
   * How long a mark waits for a pixel before it resolves `timeout`. Generous on
   * purpose: the point of this metric is to catch the frames that took far too
   * long, and a ceiling tight enough to be tidy would discard exactly those.
   */
  readonly timeoutMs?: number;
  /**
   * Marks retained while a measurement is open. A drag that outruns its frames
   * queues them; past this many the OLDEST is kept (it carries the wait being
   * measured) and the excess is folded into `coalesced`.
   */
  readonly maxPending?: number;
  /** Lattice shape. */
  readonly lattice?: PixelLatticeOptions;
  /** Per-channel byte tolerance for "the pixel changed". Exact by default. */
  readonly tolerance?: number;
  /**
   * How far (device px) the pointer must travel before the lattice is rebuilt
   * around its new position. Rebuilding every frame would be correct and would
   * also double the read-backs on every confirming frame, since a baseline and
   * its comparison must be read at the SAME points.
   */
  readonly pointerRebuildPx?: number;
}

const DEFAULT_TIMEOUT_MS = 2_000;
const DEFAULT_MAX_PENDING = 64;
const DEFAULT_POINTER_REBUILD_PX = 48;

/** One input the probe is still waiting to see on screen. */
interface PendingMark {
  gesture: InputGesture;
  inputMs: number;
  coalesced: number;
  renderedFrames: number;
  probeMs: number;
  /** Was a reference read of the screen already on record when this arrived? */
  baselinePrecededInput: boolean;
}

/**
 * Measures input→paint latency, confirmed by pixels.
 *
 * Lifecycle, per rendered frame while armed:
 *
 * ```text
 *   pointer event ──► markInput()          (a push; nothing else)
 *                          │
 *   rAF tick ──► render ──►│──► onFrame()  (read the lattice, compare, resolve)
 * ```
 *
 * `onFrame` must be called INSIDE the turn that rendered, before the browser
 * composites: the drawing buffer is not preserved, so a read one task later
 * reads black. The profiler calls it from the frame-metrics publish path, which
 * runs synchronously after `core.render` returns.
 */
export class InputLatencyProbe {
  private readonly now: () => number;
  private readonly timeoutMs: number;
  private readonly maxPending: number;
  private readonly lattice: PixelLatticeOptions;
  private readonly tolerance: number;
  private readonly pointerRebuildPx: number;

  private enabled = false;
  private sampler: SyncPixelSampler | null = null;
  private canvas: HTMLCanvasElement | null = null;

  /** The newest pointer position, in CLIENT coordinates (no layout read yet). */
  private pointerClient: { x: number; y: number } | null = null;

  private pending: PendingMark | null = null;
  /** Inputs folded into `pending` since it opened, including the first. */
  private pendingCount = 0;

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
  }

  /** Is the probe measuring? The input path tests exactly this. */
  isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * Arm or disarm. Disarming abandons an open measurement rather than letting
   * it resolve later against a baseline nobody is maintaining any more.
   */
  setEnabled(enabled: boolean): readonly InputLatencySample[] {
    if (enabled === this.enabled) return NO_LATENCY_SAMPLES;
    this.enabled = enabled;
    if (enabled) {
      this.forgetBaseline();
      return NO_LATENCY_SAMPLES;
    }
    const abandoned = this.resolvePending('abandoned', this.now(), 0);
    this.forgetBaseline();
    this.pointerClient = null;
    return abandoned;
  }

  /**
   * Install the surface read-back. `null` says this host has none — every
   * measurement then resolves `no-sampler`, which is the honest answer on the
   * IPC host whose pixels arrive asynchronously.
   */
  setPixelSampler(sampler: SyncPixelSampler | null): void {
    this.sampler = sampler;
    this.forgetBaseline();
  }

  /** Does the probe have a surface it can read? */
  hasPixelSampler(): boolean {
    return this.sampler !== null;
  }

  /**
   * Record a real pointer input.
   *
   * `gesture` `null` tracks the pointer WITHOUT opening a measurement — hover
   * moves keep the lattice's pointer anchor current so the first click of a
   * gesture reads near where the user is looking, without claiming a hover is
   * one of the three measured gestures.
   *
   * `atMs` is the event's own timestamp where the caller has a credible one.
   * Using it puts the browser's pre-dispatch queueing inside the measurement,
   * which is the half a `performance.now()` in the handler has already lost.
   */
  markInput(
    gesture: InputGesture | null,
    atMs: number,
    clientX: number,
    clientY: number,
    canvas: HTMLCanvasElement,
  ): void {
    if (!this.enabled) return;
    this.canvas = canvas;
    this.pointerClient = { x: clientX, y: clientY };
    if (gesture === null) return;
    if (this.pending) {
      // A paint answers everything that arrived before it, so the OLDEST
      // waiting input is the one whose delay the user is living through. Later
      // inputs are counted, not substituted.
      if (this.pendingCount < this.maxPending) this.pendingCount++;
      this.pending.coalesced = this.pendingCount;
      return;
    }
    this.pendingCount = 1;
    this.pending = {
      gesture,
      inputMs: atMs,
      coalesced: 1,
      renderedFrames: 0,
      probeMs: 0,
      baselinePrecededInput: this.baseline !== null,
    };
  }

  /**
   * Close out one tick of the drive loop, returning whatever resolved on it.
   *
   * On a rendered frame this reads the lattice ONCE: either to compare against
   * the baseline (a measurement is open) or to refresh the baseline (none is).
   * In a render-on-demand loop at rest there are no rendered frames, so an idle
   * canvas costs the probe nothing at all.
   */
  onFrame(frame: LatencyFrameInput): readonly InputLatencySample[] {
    if (!this.enabled) return NO_LATENCY_SAMPLES;

    const pending = this.pending;
    if (!frame.rendered) {
      // Not a paint: nothing to read, but a measurement can still age out.
      if (pending && frame.nowMs - pending.inputMs > this.timeoutMs) {
        return this.resolvePending('timeout', frame.nowMs, frame.tilesRerastered);
      }
      return NO_LATENCY_SAMPLES;
    }

    if (pending) pending.renderedFrames++;

    const sampler = this.sampler;
    if (!sampler) {
      return pending
        ? this.resolvePending('no-sampler', frame.nowMs, frame.tilesRerastered)
        : NO_LATENCY_SAMPLES;
    }

    const surface = this.readSurface();
    if (!surface) {
      return pending
        ? this.resolvePending('no-sampler', frame.nowMs, frame.tilesRerastered)
        : NO_LATENCY_SAMPLES;
    }

    if (this.baseline && this.baselinePoints.length > 0 && pending) {
      const probeStart = this.now();
      const next = samplePixelSignature(this.baselinePoints, sampler);
      const probeMs = this.now() - probeStart;
      pending.probeMs += probeMs;
      const changed = countChangedPoints(this.baseline, next, this.tolerance);
      if (changed > 0) {
        const sample: InputLatencySample = {
          kind: 'pixel-confirmed',
          gesture: pending.gesture,
          inputMs: pending.inputMs,
          coalesced: pending.coalesced,
          renderedFrames: pending.renderedFrames,
          tilesRerastered: frame.tilesRerastered,
          probeMs: pending.probeMs,
          latencyMs: Math.max(0, frame.nowMs - pending.inputMs),
          changedPoints: changed,
          sampledPoints: this.baselinePoints.length,
          baselinePrecededInput: pending.baselinePrecededInput,
        };
        this.pending = null;
        this.pendingCount = 0;
        // The screen has moved on; the next measurement needs the screen as it
        // stands now. Reuse the same points unless the pointer has wandered,
        // so the ordinary drag frame stays at one read-back.
        this.adoptBaseline(next, surface);
        return [sample];
      }
      if (frame.nowMs - pending.inputMs > this.timeoutMs) {
        // Frames ran and the lattice never moved. Either nothing visible
        // changed, or nothing the lattice looked at did. Neither is a latency.
        return this.resolvePending(
          'no-pixel-change',
          frame.nowMs,
          frame.tilesRerastered,
        );
      }
      return NO_LATENCY_SAMPLES;
    }

    // No usable baseline (first armed frame, a resize, a new sampler) — or no
    // measurement open. Either way this frame's job is to leave a baseline the
    // NEXT input can be measured against.
    const probeStart = this.now();
    this.rebuildBaseline(surface, sampler);
    if (pending) pending.probeMs += this.now() - probeStart;
    return NO_LATENCY_SAMPLES;
  }

  /** Drop every measurement and the baseline (teardown, page switch). */
  reset(): readonly InputLatencySample[] {
    const abandoned = this.resolvePending('abandoned', this.now(), 0);
    this.forgetBaseline();
    this.pointerClient = null;
    this.canvas = null;
    return abandoned;
  }

  // ── internals ──────────────────────────────────────────────────────────────

  private resolvePending(
    reason: UnconfirmedReason,
    nowMs: number,
    tilesRerastered: number,
  ): readonly InputLatencySample[] {
    const pending = this.pending;
    if (!pending) return NO_LATENCY_SAMPLES;
    this.pending = null;
    this.pendingCount = 0;
    return [
      {
        kind: 'unconfirmed',
        reason,
        gesture: pending.gesture,
        inputMs: pending.inputMs,
        coalesced: pending.coalesced,
        renderedFrames: pending.renderedFrames,
        tilesRerastered,
        probeMs: pending.probeMs,
        waitedMs: Math.max(0, nowMs - pending.inputMs),
      },
    ];
  }

  /**
   * The surface's device-pixel size, and the pointer's position in it.
   * One `getBoundingClientRect()` per rendered frame while armed — a layout
   * read the input path deliberately does not make.
   */
  private readSurface(): SurfaceSize | null {
    const canvas = this.canvas;
    if (!canvas) return null;
    const width = canvas.width;
    const height = canvas.height;
    if (width <= 0 || height <= 0) return null;
    return { width, height };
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

  /** Read a fresh baseline at freshly-built points. */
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

  /**
   * Take an ALREADY-READ signature as the next baseline, keeping its points —
   * so a confirming frame costs one read-back, not two. The points are dropped
   * (and rebuilt on the next frame) when the surface resized or the pointer has
   * travelled far enough that its ring no longer sits where the user is acting.
   */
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
