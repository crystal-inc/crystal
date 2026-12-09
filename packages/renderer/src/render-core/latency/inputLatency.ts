// packages/renderer/src/render-core/latency/inputLatency.ts
//
// The VOCABULARY and the PURE parts of input→paint latency: what a gesture is,
// where on the surface the confirmation reads pixels, how two reads are
// compared, and what one measurement looks like once it resolves.
//
// This is the metric that IS the feeling. Everything else the profiler reports
// is a cost; this is the delay a hand notices. It is therefore held to a
// stricter standard than the rest: a sample either carries a latency that a
// CHANGED PIXEL closed, or it carries no latency at all and says why. A frame
// boundary is not the same claim — the loop can run a frame that paints nothing
// the eye can see, and reporting that as "the input landed" is precisely the
// lie the profiler already told about `browserGapMs`.

import type { RGBA } from '@repo/paint';
import {
  latencyStats,
  type LatencyStats,
} from '../instrumentation/flipGateMetrics';

/**
 * The gestures input→paint is measured for.
 *
 * Kept apart rather than averaged: drag writes presence, camera the viewport,
 * selection chrome, and creation authors then previews a node — different
 * paths through the frame, so one being slow says nothing about the others.
 *
 * A handler that performs none of these is simply not measured (see
 * `InputHandler.latencyGesture`): an unclassified sample would land in whichever
 * bucket happened to be nearest, which is worse than a gap.
 */
export type InputGesture = 'drag' | 'camera' | 'selection' | 'creation';

/** Identity of the visual state produced by one input. */
export interface InputVisualIdentity {
  readonly inputSeq: number;
  readonly sceneRevision: number;
  readonly viewportRevision: number;
}

/** Frame composition reported since native frame-reply v2. Omitted for v1. */
interface PresentedFrameComposition {
  /** A null demand identifies a frame rendered to drain readbacks. */
  readonly demand?: 'fresh' | 'clock' | 'continuation' | null;
  /** Highest input sequence applied when this frame rendered. */
  readonly containedInputSeq?: number;
}

/** Exact visual identity acknowledged after the backend present call returns. */
export interface PresentedVisualIdentity
  extends InputVisualIdentity, PresentedFrameComposition {
  readonly frameId: number;
  readonly presentedAtMs: number;
}

export type InputLatencyConfirmation = 'pixel' | 'presented-frame';

interface ConfirmedInputLatencyBase extends InputVisualIdentity {
  readonly kind: 'confirmed';
  readonly gesture?: InputGesture;
}

/** Same-clock input→readback measurement confirmed by changed readable pixels. */
export interface PixelConfirmedInputLatency extends ConfirmedInputLatencyBase {
  readonly confirmation: 'pixel';
  readonly inputMs: number;
  readonly latencyMs: number;
  readonly changedPoints: number;
  readonly sampledPoints: number;
  readonly baselinePrecededInput: boolean;
  readonly probeMs: number;
  readonly coalesced: number;
  readonly renderedFrames: number;
  readonly tilesRerastered: number;
}

/**
 * Exact native presentation identity plus a JS-observed receipt upper bound.
 * `nativePresentedAtMs` is native-clock evidence only and is never subtracted
 * from the JS input timestamp. The receipt bound cannot satisfy absolute
 * latency eligibility.
 */
export interface PresentedFrameConfirmedInputLatency
  extends ConfirmedInputLatencyBase, PresentedFrameComposition {
  readonly confirmation: 'presented-frame';
  readonly frameId: number;
  readonly inputMs: number;
  readonly nativePresentedAtMs: number;
  readonly receiptUpperBoundMs: number;
  readonly absoluteLatencyEligible: false;
}

export type ConfirmedInputLatency =
  | PixelConfirmedInputLatency
  | PresentedFrameConfirmedInputLatency;

export type UnresolvedInputLatencyKind =
  | 'superseded'
  | 'unpainted'
  | 'timed-out'
  | 'unsupported';

export interface BoundUnresolvedInputLatency extends InputVisualIdentity {
  readonly kind: UnresolvedInputLatencyKind;
  readonly gesture?: InputGesture;
}

/**
 * A reservation that terminalized before a visual commit existed. Omitting the
 * visual revisions is deliberate: rejection, cancellation, and timeout must
 * not publish the pre-commit tuple as though it had settled successfully.
 */
export interface UnboundUnresolvedInputLatency {
  readonly kind: Exclude<UnresolvedInputLatencyKind, 'unpainted'>;
  readonly inputSeq: number;
  readonly gesture?: InputGesture;
  readonly sceneRevision?: never;
  readonly viewportRevision?: never;
}

export type UnresolvedInputLatency =
  | BoundUnresolvedInputLatency
  | UnboundUnresolvedInputLatency;

/** Every {@link InputGesture}, in the order the overlay lists them. */
export const INPUT_GESTURES: readonly InputGesture[] = Object.freeze([
  'drag',
  'camera',
  'selection',
  'creation',
] as const);

/**
 * Reads ONE device pixel off the painted surface, synchronously.
 *
 * Synchronous is a requirement, not a preference. The GL surface is created
 * with `preserveDrawingBuffer: false`, so the pixels exist only inside the turn
 * that painted them; a read posted to a later task reads a cleared buffer. A
 * host whose read-back is asynchronous (the IPC/native host) therefore cannot
 * supply this, and the probe reports `no-sampler` rather than inventing a
 * number.
 */
export type SyncPixelSampler = (x: number, y: number) => RGBA | null;

/** A device-pixel coordinate on the painted surface, top-left origin. */
export interface PixelPoint {
  readonly x: number;
  readonly y: number;
}

/** The painted surface's device-pixel dimensions. */
export interface SurfaceSize {
  readonly width: number;
  readonly height: number;
}

/** How the confirmation lattice is shaped. */
export interface PixelLatticeOptions {
  /** Columns in the surface-wide grid. */
  readonly gridCols: number;
  /** Rows in the surface-wide grid. */
  readonly gridRows: number;
  /**
   * Radii (device px) of the rings placed around the pointer. Each ring
   * contributes four points on the diagonals or the axes, alternating, so two
   * rings never sit on the same ray.
   */
  readonly pointerRings: readonly number[];
}

/**
 * The default lattice: a 4×3 surface grid plus two rings around the pointer.
 *
 * The two halves answer different failures. The grid catches a change anywhere —
 * a camera move, a node dragged across the canvas, a background repaint. The
 * pointer rings catch a change that is SMALL and LOCAL, which a grid with
 * hundreds of pixels between its points would step straight over: a marquee edge
 * leaving the press point, a handle lighting up under the cursor.
 *
 * Twenty-one points is a deliberate ceiling. Every point is one synchronous
 * `glReadPixels`, and the probe reads the whole lattice once per rendered frame
 * while it is armed — so the count is the instrument's own cost, and the cost is
 * paid inside the very frame whose latency is being measured. It is reported
 * (`probeMs`) for the same reason render-core reports `stalenessUs`.
 */
export const DEFAULT_PIXEL_LATTICE: PixelLatticeOptions = Object.freeze({
  gridCols: 4,
  gridRows: 3,
  pointerRings: Object.freeze([12, 32]),
});

/**
 * Build the device-pixel points the confirmation compares.
 *
 * Pure and deterministic: the same surface and pointer always give the same
 * points in the same order, which is what lets two reads be compared entry by
 * entry. Points are rounded to integers, clamped inside the surface, and
 * de-duplicated — a pointer near a corner would otherwise stack several ring
 * points on the same pixel and weight it.
 *
 * A degenerate surface (zero or negative in either axis) yields no points, and
 * the probe treats that as "nothing to confirm against".
 */
export function buildPixelLattice(
  surface: SurfaceSize,
  pointer: PixelPoint | null,
  options: PixelLatticeOptions = DEFAULT_PIXEL_LATTICE,
): PixelPoint[] {
  const width = Math.floor(surface.width);
  const height = Math.floor(surface.height);
  if (width <= 0 || height <= 0) return [];

  const seen = new Set<number>();
  const points: PixelPoint[] = [];
  const push = (rawX: number, rawY: number): void => {
    const x = clampInt(rawX, 0, width - 1);
    const y = clampInt(rawY, 0, height - 1);
    const key = y * width + x;
    if (seen.has(key)) return;
    seen.add(key);
    points.push({ x, y });
  };

  const cols = Math.max(1, Math.floor(options.gridCols));
  const rows = Math.max(1, Math.floor(options.gridRows));
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      // Cell CENTRES rather than edges: a point on the surface edge reads the
      // clamp, and a point on a tile seam reads whichever tile won.
      push(((col + 0.5) / cols) * width, ((row + 0.5) / rows) * height);
    }
  }

  if (pointer) {
    push(pointer.x, pointer.y);
    options.pointerRings.forEach((radius, index) => {
      const r = Math.abs(radius);
      if (r <= 0) return;
      // Alternate axes and diagonals so successive rings never share a ray.
      if (index % 2 === 0) {
        push(pointer.x + r, pointer.y);
        push(pointer.x - r, pointer.y);
        push(pointer.x, pointer.y + r);
        push(pointer.x, pointer.y - r);
      } else {
        const d = r * Math.SQRT1_2;
        push(pointer.x + d, pointer.y + d);
        push(pointer.x - d, pointer.y + d);
        push(pointer.x + d, pointer.y - d);
        push(pointer.x - d, pointer.y - d);
      }
    });
  }

  return points;
}

/**
 * One read of a lattice: the packed `0xRRGGBBAA` value per point, in the
 * lattice's own order, with {@link UNREADABLE} where the surface answered
 * nothing. A typed array rather than objects so a read allocates once and
 * comparing two of them is a loop over numbers.
 *
 * `Float64Array` rather than `Int32Array` because the packing uses all
 * thirty-two bits: opaque white packs to `0xFFFFFFFF`, which as a signed
 * integer is `-1` — the same value any sentinel outside the range would need.
 * A float64 holds every 32-bit integer exactly AND has room left over for one.
 */
export type PixelSignature = Float64Array;

/** The signature entry for a point the surface would not answer for. */
export const UNREADABLE = -1;

/**
 * Read `points` off the surface into a signature.
 *
 * Channels arrive normalized (0–1) and are quantized back to bytes, because a
 * byte is what the surface actually holds and comparing floats would make the
 * last bit of a division into a pixel change.
 */
export function samplePixelSignature(
  points: readonly PixelPoint[],
  sampler: SyncPixelSampler,
): PixelSignature {
  const signature = new Float64Array(points.length);
  for (let i = 0; i < points.length; i++) {
    const point = points[i]!;
    let rgba: RGBA | null;
    try {
      rgba = sampler(point.x, point.y);
    } catch {
      // A read-back that throws is a surface that cannot answer, not a crash
      // worth taking the frame down for.
      rgba = null;
    }
    signature[i] = rgba ? packRgba(rgba) : UNREADABLE;
  }
  return signature;
}

/**
 * How many entries of `next` differ from `baseline` by more than `tolerance`
 * on any channel.
 *
 * `tolerance` defaults to exact: the two frames either put the same bytes on
 * the screen at that point or they did not, and a rendered frame that produced
 * identical bytes everywhere the lattice looked is, to the eye, the frame
 * before it. A non-zero tolerance exists for a surface with dithering or
 * post-processing noise, and costs strictness.
 *
 * A changed pixel requires two readable values. An unreadable transition is
 * incomplete evidence, never visual confirmation.
 */
export function countChangedPoints(
  baseline: PixelSignature,
  next: PixelSignature,
  tolerance = 0,
): number {
  const length = Math.min(baseline.length, next.length);
  let changed = 0;
  for (let i = 0; i < length; i++) {
    const a = baseline[i]!;
    const b = next[i]!;
    if (a === b) continue;
    if (a === UNREADABLE || b === UNREADABLE) continue;
    if (channelsDiffer(a, b, tolerance)) changed++;
  }
  return changed;
}

/** Why a measurement resolved without a pixel ever confirming it. */
export type UnconfirmedReason =
  /**
   * No synchronous pixel read-back on this host. The native/IPC host answers
   * pixels asynchronously, so nothing here can confirm a paint on it.
   */
  | 'no-sampler'
  /**
   * Frames rendered and the lattice never moved. Either the input genuinely
   * changed nothing visible, or it changed something no lattice point looked
   * at. Both are honest; neither is a latency.
   */
  | 'no-pixel-change'
  /** The wait ran past the probe's ceiling without a rendered frame answering. */
  | 'timeout'
  /** The probe was disarmed, the surface changed, or the engine tore down. */
  | 'abandoned';

/** What every sample carries, confirmed or not. */
interface InputLatencyMark {
  /** Which gesture the input belonged to. */
  readonly gesture: InputGesture;
  /**
   * The event's own timestamp, on the `performance.now()` clock. Taken from
   * `PointerEvent.timeStamp` where that is credible, so the queueing the
   * browser did before any JavaScript ran is inside the measurement — which is
   * the half of the delay a hand feels and a `performance.now()` taken in the
   * handler has already lost.
   */
  readonly inputMs: number;
  /**
   * How many input events this measurement stands for. A paint answers every
   * input that arrived before it, so a drag whose frames run behind its
   * pointer resolves ONE sample carrying the oldest input's wait and the count
   * of everything that queued behind it. Reporting the newest input instead
   * would report a fast tool that feels slow.
   */
  readonly coalesced: number;
  /** Rendered frames the loop produced between the input and this resolution. */
  readonly renderedFrames: number;
  /**
   * render-core's own claim for the resolving frame: tiles it re-rasterized.
   * Carried beside the pixel verdict rather than instead of it — when the two
   * disagree (tiles re-rastered, no pixel moved) that is itself the finding.
   */
  readonly tilesRerastered: number;
  /** Milliseconds the probe's own read-backs cost across this measurement. */
  readonly probeMs: number;
}

/** A measurement a changed pixel closed. */
export interface PixelConfirmedLatency extends InputLatencyMark {
  readonly kind: 'pixel-confirmed';
  /** Input → the read-back that saw the change (ms). */
  readonly latencyMs: number;
  /** Lattice points whose bytes moved. */
  readonly changedPoints: number;
  /** Lattice points read. */
  readonly sampledPoints: number;
  /**
   * Was the REFERENCE read taken before the input?
   *
   * It normally is: the probe re-reads the lattice after every rendered frame,
   * so the screen the input arrived to is on record. It is not on the first
   * measurement after the probe arms or the surface resizes — there the
   * reference is a frame that already followed the input, and a change seen
   * against it may have landed on that earlier frame. Such a sample is an
   * UPPER BOUND on the latency, not a measurement of it, and says so rather
   * than being quietly averaged in with the rest.
   */
  readonly baselinePrecededInput: boolean;
}

/** A measurement that ended without a pixel confirming it. */
export interface UnconfirmedLatency extends InputLatencyMark {
  readonly kind: 'unconfirmed';
  readonly reason: UnconfirmedReason;
  /** How long the measurement waited before giving up (ms). */
  readonly waitedMs: number;
}

/**
 * One resolved input→paint measurement.
 *
 * A union rather than a nullable `latencyMs`, for the reason T5 made GPU timing
 * one: a reader cannot take the number without seeing what kind of number it
 * is. There is no arm of this type that carries a latency nothing confirmed.
 */
export type InputLatencySample =
  | ConfirmedInputLatency
  | UnresolvedInputLatency
  | PixelConfirmedLatency
  | UnconfirmedLatency;

/** Empty, shared — a frame that resolved nothing allocates nothing. */
export const NO_LATENCY_SAMPLES: readonly InputLatencySample[] = Object.freeze(
  [],
);

/** Per-gesture latency percentiles plus what could not be confirmed. */
export interface GestureLatencyReadout {
  readonly gesture: InputGesture;
  /** Percentiles over the CONFIRMED samples only. */
  readonly stats: LatencyStats;
  /** Confirmed samples in the window. */
  readonly confirmed: number;
  /** Confirmed samples eligible for same-clock latency percentiles. */
  readonly absoluteConfirmed: number;
  /** Exact native presents carrying only a JS receipt upper bound. */
  readonly receiptUpperBounds: number;
  /** Unconfirmed samples in the window, by reason. */
  readonly unconfirmed: Readonly<Partial<Record<UnconfirmedReason, number>>>;
  /** Σ unconfirmed. */
  readonly unconfirmedTotal: number;
}

/** The whole input→paint readout for a window of samples. */
export interface InputLatencyReadout {
  readonly gestures: readonly GestureLatencyReadout[];
  /** Confirmed samples across every gesture. */
  readonly confirmedTotal: number;
  /** Confirmed samples eligible for same-clock latency statistics. */
  readonly absoluteConfirmedTotal: number;
  /** Native present confirmations carrying receipt upper bounds only. */
  readonly receiptUpperBoundTotal: number;
  /** Unconfirmed samples across every gesture. */
  readonly unconfirmedTotal: number;
  /** Worst confirmed latency in the window (ms); `0` when none confirmed. */
  readonly worstMs: number;
  /** Σ of the probe's own read-back cost across the window (ms). */
  readonly probeMs: number;
  /**
   * Confirmed samples whose reference read followed the input — upper bounds
   * rather than measurements. Counted so a window built entirely out of them
   * cannot be read as a clean result.
   */
  readonly boundedTotal: number;
}

/** The readout of an empty window. */
export const EMPTY_INPUT_LATENCY_READOUT: InputLatencyReadout = Object.freeze({
  gestures: Object.freeze([]),
  confirmedTotal: 0,
  absoluteConfirmedTotal: 0,
  receiptUpperBoundTotal: 0,
  unconfirmedTotal: 0,
  worstMs: 0,
  probeMs: 0,
  boundedTotal: 0,
});

/**
 * Summarize samples per gesture. Pure — the overlay and the spike harness share
 * it, and the percentile definition is `flipGateMetrics.latencyStats`, so the
 * profiler and the flip gate cannot disagree about what p95 means.
 *
 * Only CONFIRMED samples enter the percentiles. Folding an unconfirmed one in
 * as a zero would flatter the tool and as its timeout would slander it; it is
 * counted, by reason, beside them instead.
 */
export function summariseInputLatency(
  samples: readonly InputLatencySample[],
): InputLatencyReadout {
  if (samples.length === 0) return EMPTY_INPUT_LATENCY_READOUT;

  const confirmedByGesture = new Map<InputGesture, number[]>();
  const unconfirmedByGesture = new Map<
    InputGesture,
    Partial<Record<UnconfirmedReason, number>>
  >();
  let confirmedTotal = 0;
  let absoluteConfirmedTotal = 0;
  let receiptUpperBoundTotal = 0;
  let unconfirmedTotal = 0;
  let worstMs = 0;
  let probeMs = 0;
  let boundedTotal = 0;

  for (const sample of samples) {
    probeMs += 'probeMs' in sample ? sample.probeMs : 0;
    if (
      sample.kind === 'confirmed' &&
      sample.confirmation === 'presented-frame'
    ) {
      confirmedTotal++;
      receiptUpperBoundTotal++;
      boundedTotal++;
      continue;
    }
    if (sample.kind === 'pixel-confirmed' || sample.kind === 'confirmed') {
      const gesture = sample.gesture;
      if (gesture === undefined) {
        confirmedTotal++;
        absoluteConfirmedTotal++;
        if (!sample.baselinePrecededInput) boundedTotal++;
        if (sample.latencyMs > worstMs) worstMs = sample.latencyMs;
        continue;
      }
      const bucket = confirmedByGesture.get(gesture) ?? [];
      bucket.push(sample.latencyMs);
      confirmedByGesture.set(gesture, bucket);
      confirmedTotal++;
      absoluteConfirmedTotal++;
      if (!sample.baselinePrecededInput) boundedTotal++;
      if (sample.latencyMs > worstMs) worstMs = sample.latencyMs;
      continue;
    }
    const gesture = sample.gesture;
    if (gesture !== undefined) {
      const reasons = unconfirmedByGesture.get(gesture) ?? {};
      const reason: UnconfirmedReason =
        sample.kind === 'unconfirmed'
          ? sample.reason
          : sample.kind === 'timed-out'
            ? 'timeout'
            : sample.kind === 'unsupported'
              ? 'no-sampler'
              : 'abandoned';
      reasons[reason] = (reasons[reason] ?? 0) + 1;
      unconfirmedByGesture.set(gesture, reasons);
    }
    unconfirmedTotal++;
  }

  const gestures: GestureLatencyReadout[] = [];
  for (const gesture of INPUT_GESTURES) {
    const confirmed = confirmedByGesture.get(gesture) ?? [];
    const receiptUpperBounds = samples.filter(
      (sample) =>
        sample.kind === 'confirmed' &&
        sample.confirmation === 'presented-frame' &&
        sample.gesture === gesture,
    ).length;
    const unconfirmed = unconfirmedByGesture.get(gesture) ?? {};
    const unconfirmedCount = Object.values(unconfirmed).reduce(
      (sum, n) => sum + n,
      0,
    );
    if (
      confirmed.length === 0 &&
      receiptUpperBounds === 0 &&
      unconfirmedCount === 0
    )
      continue;
    gestures.push({
      gesture,
      stats: latencyStats(confirmed),
      confirmed: confirmed.length + receiptUpperBounds,
      absoluteConfirmed: confirmed.length,
      receiptUpperBounds,
      unconfirmed,
      unconfirmedTotal: unconfirmedCount,
    });
  }

  return {
    gestures,
    confirmedTotal,
    absoluteConfirmedTotal,
    receiptUpperBoundTotal,
    unconfirmedTotal,
    worstMs,
    probeMs,
    boundedTotal,
  };
}

/**
 * Pack normalized channels into `0xRRGGBBAA`, as the surface holds them.
 * Multiplication rather than `<<` so the result stays a POSITIVE integer: the
 * shift operators work on signed 32-bit values and would turn a bright pixel
 * negative, colliding with {@link UNREADABLE}.
 */
function packRgba(rgba: RGBA): number {
  return (
    toByte(rgba.r) * 0x1000000 +
    toByte(rgba.g) * 0x10000 +
    toByte(rgba.b) * 0x100 +
    toByte(rgba.a)
  );
}

function toByte(channel: number): number {
  if (!Number.isFinite(channel)) return 0;
  return clampInt(channel * 255, 0, 255);
}

function channelsDiffer(a: number, b: number, tolerance: number): boolean {
  for (const scale of CHANNEL_SCALES) {
    const left = Math.floor(a / scale) % 0x100;
    const right = Math.floor(b / scale) % 0x100;
    if (Math.abs(left - right) > tolerance) return true;
  }
  return false;
}

/** The place value of each packed channel, most significant first. */
const CHANNEL_SCALES = [0x1000000, 0x10000, 0x100, 1] as const;

function clampInt(value: number, min: number, max: number): number {
  const rounded = Math.round(value);
  if (!Number.isFinite(rounded)) return min;
  if (rounded < min) return min;
  if (rounded > max) return max;
  return rounded;
}
