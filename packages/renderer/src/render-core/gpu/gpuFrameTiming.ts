// packages/renderer/src/render-core/gpu/gpuFrameTiming.ts
//
// What a GPU number from this package MEANS, as a value type.
//
// The frame ends, on the CPU, at `flush_and_submit()` — which submits and
// returns. Everything the GPU then does to turn those commands into pixels has
// never been measured anywhere in this repository, so a GPU-bound canvas reports
// single-digit milliseconds and feels terrible, correctly.
//
// There are two ways to close that gap in a browser and they are NOT the same
// number:
//
//   - a REAL measurement, from `EXT_disjoint_timer_query_webgl2`: nanoseconds
//     the GPU spent executing the commands issued between begin and end;
//   - a BOUND, available everywhere: submit-return to the next frame-loop entry.
//     That interval CONTAINS the GPU work and the compositor and any idle wait,
//     so it is an upper bound and never a measurement.
//
// Reporting the second as if it were the first is exactly the defect this whole
// plan exists to fix (`browserGapMs`, whose doc comment claimed the browser's
// cost for our own geometry fixpoint). So the discriminant is in the TYPE: a
// consumer cannot read `gpuMs` without having seen `kind`.

/** How a GPU number was obtained. */
export type GpuTimingMethod =
  /** `EXT_disjoint_timer_query_webgl2` — GPU-side elapsed time. */
  | 'timer-query'
  /** Submit-return → next loop entry — an upper bound on GPU + compositor. */
  | 'loop-bound'
  /**
   * `MTLCommandBuffer` GPUStartTime/GPUEndTime on the presenting buffer — the
   * native host's GPU-side elapsed time. Strictly better than anything WebGL
   * offers: no extension to negotiate and no disjoint to guard against, which
   * is why the native path never needs a fallback bound.
   */
  | 'metal-command-buffer';

/**
 * One frame's GPU timing, attributed to the frame it BELONGS to.
 *
 * A timer query answers a frame or two after the frame it timed, so the sample
 * carries the id of the frame it measured, not the frame that read it. A
 * consumer joins backwards by {@link frameId}; {@link lagFrames} says how far
 * back that is, and is the number to watch if the join ever looks wrong.
 */
export type GpuFrameTiming = MeasuredGpuFrameTiming | BoundedGpuFrameTiming;

interface GpuFrameTimingBase {
  /**
   * The id {@link GpuTimingChannel.beginFrame} assigned to the frame this
   * timing describes. Monotonic, and it counts RENDERED frames only — a tick
   * that did not call `render()` never gets an id.
   */
  readonly frameId: number;
  /** Frames elapsed between that frame and this sample becoming readable. */
  readonly lagFrames: number;
  /** The number, in milliseconds. Read {@link GpuFrameTiming.kind} first. */
  readonly gpuMs: number;
}

/**
 * A real GPU-side elapsed time — from a WebGL timer query on the browser host,
 * or from the presenting `MTLCommandBuffer` on the native one. Both are the
 * GPU's own account of the frame, so they carry the same `kind` and the same
 * `gpuMs`, and the overlay compares the two platforms without a special case.
 */
export interface MeasuredGpuFrameTiming extends GpuFrameTimingBase {
  readonly kind: 'measured';
  readonly method: 'timer-query' | 'metal-command-buffer';
}

/** An upper bound on GPU + compositor, not a measurement of either. */
export interface BoundedGpuFrameTiming extends GpuFrameTimingBase {
  readonly kind: 'bound';
  readonly method: 'loop-bound';
  /**
   * Which event closed the interval.
   *
   * `'loop-entry'` — the caller reported the next frame-loop entry, so the
   * bound is submit-return → next rAF callback: the tightest this method gets.
   *
   * `'next-render'` — no loop entry was reported and the NEXT `beginFrame`
   * closed it, so the interval additionally contains that frame's TypeScript
   * work before `render()`. Still an upper bound, just a looser one.
   */
  readonly closedBy: 'loop-entry' | 'next-render';
}

/**
 * What the number on screen is, in words the overlay can print verbatim.
 *
 * The overlay must be able to say which of the two it is showing without
 * knowing how either works, and R6 requires it to be able to say when timer
 * queries are ACTIVE — they are not free and can serialise the pipeline on some
 * drivers, which is the thing being measured.
 */
export interface GpuTimingDescriptor {
  readonly method: GpuTimingMethod;
  /** `true` only for a real measurement. `false` means the value is a bound. */
  readonly measured: boolean;
  /** Short label for a legend row. */
  readonly label: string;
  /** One sentence a reader can act on. */
  readonly detail: string;
  /**
   * `true` when producing this number costs the frame something. Timer queries
   * do; a pair of `performance.now()` reads does not.
   */
  readonly perturbs: boolean;
}

export const GPU_TIMING_DESCRIPTORS: Readonly<
  Record<GpuTimingMethod, GpuTimingDescriptor>
> = Object.freeze({
  'timer-query': Object.freeze({
    method: 'timer-query',
    measured: true,
    label: 'GPU (timer query)',
    detail:
      'GPU-side elapsed time for the frame, from EXT_disjoint_timer_query_webgl2. ' +
      'Timer queries are active and can serialise the driver pipeline.',
    perturbs: true,
  }),
  'metal-command-buffer': Object.freeze({
    method: 'metal-command-buffer',
    measured: true,
    label: 'GPU (Metal)',
    detail:
      'GPU-side elapsed time for the frame, from the presenting MTLCommandBuffer. ' +
      'Timestamps the driver records anyway — reading them costs the frame nothing.',
    perturbs: false,
  }),
  'loop-bound': Object.freeze({
    method: 'loop-bound',
    measured: false,
    label: 'GPU + compositor (bound)',
    detail:
      'Upper bound only: submit-return to the next frame-loop entry, which ' +
      'contains GPU execution, the compositor and any idle wait. No timer-query ' +
      'extension on this context.',
    perturbs: false,
  }),
});

/**
 * Why timer queries are not in use. `null` while they are.
 *
 * Reported rather than logged: "the extension is missing" and "you left it
 * switched off" produce the same absent measurement and want different
 * responses from the reader.
 */
export type GpuTimingUnavailableReason =
  | 'disabled'
  | 'no-context'
  | 'extension-missing'
  | 'context-lost';

/** The channel's reportable state — everything the overlay needs to be honest. */
export interface GpuTimingState {
  /** Whether the channel is switched on at all. Default is OFF (R6). */
  readonly enabled: boolean;
  /** Whether a timer-query extension was found on the current context. */
  readonly timerQueryAvailable: boolean;
  /** The method in force, or `null` when the channel is off. */
  readonly method: GpuTimingMethod | null;
  /** {@link GPU_TIMING_DESCRIPTORS} for {@link method}, or `null` when off. */
  readonly descriptor: GpuTimingDescriptor | null;
  /** Why timer queries are not running, or `null` when they are. */
  readonly unavailableReason: GpuTimingUnavailableReason | null;
  /** The id of the most recent frame `beginFrame` opened. */
  readonly currentFrameId: number;
  /** Timer queries issued and not yet read back. */
  readonly pendingQueries: number;
  /**
   * `GPU_DISJOINT_EXT` events observed since the channel was created.
   *
   * A disjoint invalidates every query in flight — the GPU was interrupted, so
   * the elapsed times are meaningless. They are counted, never silently
   * dropped: a number climbing every frame means this GPU cannot be timed this
   * way, which is a finding rather than a gap.
   */
  readonly disjointEvents: number;
  /** Samples thrown away — disjoint, context loss, or aged out. */
  readonly discardedSamples: number;
  /** Frames that issued no query because too many were already in flight. */
  readonly skippedFrames: number;
}
