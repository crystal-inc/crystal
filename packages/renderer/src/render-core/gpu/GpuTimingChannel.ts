// packages/renderer/src/render-core/gpu/GpuTimingChannel.ts
//
// The GPU-timing channel: the host brackets its render call, a profiler pulls
// finished samples out.
//
// Three properties shape the whole design.
//
// 1. IT IS OFF BY DEFAULT (R6). Timer queries are not free and can serialise the
//    driver pipeline, which is the thing being measured. Disabled, `beginFrame`
//    and `endFrame` return after one boolean test and take no clock reading.
//
// 2. RESULTS ARRIVE LATE. A timer query answers a frame or two after the frame it
//    timed. Samples are therefore attributed BACKWARDS, by the frame id assigned
//    when the query was opened — never to the frame that happened to read them.
//
// 3. A DISJOINT INVALIDATES EVERYTHING IN FLIGHT. `GPU_DISJOINT_EXT` means the
//    GPU was interrupted and the elapsed times are meaningless. They are dropped
//    and COUNTED, so a device that cannot be timed this way says so instead of
//    quietly reporting nonsense.
import {
  GPU_TIMING_DESCRIPTORS,
  type GpuFrameTiming,
  type GpuTimingDescriptor,
  type GpuTimingMethod,
  type GpuTimingState,
  type GpuTimingUnavailableReason,
} from './gpuFrameTiming';
import {
  consumeDisjoint,
  resolveTimerQueryExtension,
  type TimerQueryContext,
  type TimerQueryExtension,
  type TimerQueryHandle,
} from './webglTimerQuery';

/**
 * How many queries may be in flight before a frame stops issuing them.
 *
 * Results normally lag one or two frames, so this is slack rather than a budget.
 * The cap matters when a driver stops answering: without it the pool grows for
 * as long as the session lasts.
 */
const MAX_QUERIES_IN_FLIGHT = 6;

/**
 * Frames after which an unanswered query is abandoned.
 *
 * A query that has not resolved in half a second of frames is not going to, and
 * holding it would block the queue behind it forever. Discarding is counted.
 */
const MAX_QUERY_AGE_FRAMES = 30;

/** A monotonic clock reading, in milliseconds. */
export type NowMs = () => number;

export interface GpuTimingChannelOptions {
  /**
   * The live WebGL2 context. `null` is legitimate — a host that has not
   * acquired one yet, or one lost to `webglcontextlost`.
   */
  readonly gl?: TimerQueryContext | null;
  /** Start enabled. Defaults to `false`; switching it on is a deliberate act. */
  readonly enabled?: boolean;
  /** Clock override. Tests pass one; production takes `performance.now`. */
  readonly now?: NowMs;
}

/**
 * The pull surface a profiler consumes: enable it, ask what the number means,
 * take finished samples. It never drives a frame.
 */
export interface GpuTimingReader {
  /** What the current number IS. `null` while the channel is off. */
  descriptor(): GpuTimingDescriptor | null;
  /** Everything the overlay needs to report the channel honestly. */
  state(): GpuTimingState;
  isEnabled(): boolean;
  /** Switch measurement on or off. Turning it off drops everything in flight. */
  setEnabled(enabled: boolean): void;
  /**
   * The oldest finished sample, or `null` when none is ready.
   *
   * One call yields at most one sample — a caller draining once per frame keeps
   * up with a channel that opens one query per frame. Call it in a loop to
   * flush a backlog after a stall.
   */
  takeFrameTiming(): GpuFrameTiming | null;
  /** The id `beginFrame` assigned to the most recent frame. */
  currentFrameId(): number;
}

/**
 * What a host EXPOSES to a profiler: the pull surface plus the one thing the
 * frame loop — which the host does not own — has to report.
 *
 * Bracketing the render belongs to whoever calls it, so `beginFrame` /
 * `endFrame` are deliberately not here.
 */
export interface GpuTimingProbe extends GpuTimingReader {
  /**
   * Report entry into the frame loop (the top of a rAF callback).
   *
   * OPTIONAL, and it only affects the fallback: it is what turns the bound into
   * submit-return → next rAF entry instead of submit-return → next render. The
   * channel deliberately does NOT schedule its own rAF to take this timestamp —
   * that would keep a render-on-demand loop awake and perturb the very
   * measurement it exists to take.
   */
  noteLoopEntry(nowMs?: number): void;
}

/** The host-side half: bracket the render, own the context. */
export interface GpuTimingChannel extends GpuTimingProbe {
  /**
   * Open the frame, immediately before the render call. Returns the id assigned
   * to it — the id its sample will carry back, however many frames later.
   */
  beginFrame(): number;
  /** Close the frame, immediately after the render call returns. */
  endFrame(): void;
  /**
   * Swap the context — a fresh one after `webglcontextrestored`, or `null` while
   * lost. Everything in flight belonged to the old context and is dropped.
   */
  setContext(gl: TimerQueryContext | null): void;
  /** Release every GL object the channel holds. Idempotent. */
  dispose(): void;
}

interface PendingQuery {
  readonly query: TimerQueryHandle;
  readonly frameId: number;
  readonly frameSeq: number;
}

interface PendingBound {
  readonly frameId: number;
  readonly frameSeq: number;
  readonly submitReturnMs: number;
}

/**
 * Create a GPU-timing channel over `gl`.
 *
 * Disabled unless asked. Enabled, it uses `EXT_disjoint_timer_query_webgl2`
 * where the browser exposes it and falls back to the submit-return → loop-entry
 * bound where it does not; {@link GpuTimingReader.descriptor} says which, and
 * every sample carries the same distinction in its own `kind`.
 */
export function createGpuTimingChannel(
  options: GpuTimingChannelOptions = {},
): GpuTimingChannel {
  const now: NowMs =
    options.now ??
    (typeof performance !== 'undefined'
      ? () => performance.now()
      : () => Date.now());

  let gl: TimerQueryContext | null = options.gl ?? null;
  let ext: TimerQueryExtension | null = null;
  let enabled = options.enabled === true;
  let disposed = false;

  /** Counts opened frames. `frameId` is what callers see; both move together. */
  let frameSeq = 0;
  let frameId = 0;

  let openQuery: TimerQueryHandle | null = null;
  let openFrameId = 0;
  const pendingQueries: PendingQuery[] = [];
  const readySamples: GpuFrameTiming[] = [];

  let pendingBound: PendingBound | null = null;

  let disjointEvents = 0;
  let discardedSamples = 0;
  let skippedFrames = 0;

  const deleteQuery = (query: TimerQueryHandle): void => {
    try {
      gl?.deleteQuery(query);
    } catch {
      // A context that refuses to delete is a context that is going away.
    }
  };

  /** Drop everything in flight. `count` decides whether it counts as loss. */
  const dropInFlight = (count: boolean): void => {
    if (openQuery !== null) {
      // The open query is ended before it is dropped so the target does not stay
      // occupied — a second `beginQuery` on a live TIME_ELAPSED target fails.
      if (ext !== null) {
        try {
          gl?.endQuery(ext.timeElapsed);
        } catch {
          // Already broken; the delete below is the part that matters.
        }
      }
      deleteQuery(openQuery);
      openQuery = null;
      if (count) discardedSamples += 1;
    }
    for (const pending of pendingQueries) {
      deleteQuery(pending.query);
      if (count) discardedSamples += 1;
    }
    pendingQueries.length = 0;
    if (pendingBound !== null) {
      pendingBound = null;
      if (count) discardedSamples += 1;
    }
  };

  /** Re-probe the extension against the current context. */
  const refreshExtension = (): void => {
    ext = gl === null || !enabled ? null : resolveTimerQueryExtension(gl);
  };

  const method = (): GpuTimingMethod | null => {
    if (!enabled) return null;
    return ext !== null ? 'timer-query' : 'loop-bound';
  };

  const unavailableReason = (): GpuTimingUnavailableReason | null => {
    if (!enabled) return 'disabled';
    if (gl === null) return 'no-context';
    if (gl.isContextLost()) return 'context-lost';
    if (ext === null) return 'extension-missing';
    return null;
  };

  /**
   * The once-per-frame disjoint read.
   *
   * Reading `GPU_DISJOINT_EXT` clears it, so this is the only caller. A disjoint
   * invalidates every query in flight, including the one currently open.
   */
  const checkDisjoint = (): void => {
    if (gl === null || ext === null) return;
    if (!consumeDisjoint(gl, ext)) return;
    disjointEvents += 1;
    dropInFlight(true);
  };

  /** Move any query whose result has landed into `readySamples`. */
  const harvest = (): void => {
    if (gl === null || ext === null) return;
    if (gl.isContextLost()) {
      dropInFlight(true);
      return;
    }
    while (pendingQueries.length > 0) {
      const pending = pendingQueries[0]!;
      let available: unknown;
      try {
        available = gl.getQueryParameter(
          pending.query,
          gl.QUERY_RESULT_AVAILABLE,
        );
      } catch {
        pendingQueries.shift();
        deleteQuery(pending.query);
        discardedSamples += 1;
        continue;
      }
      if (available !== true && available !== 1) {
        if (frameSeq - pending.frameSeq > MAX_QUERY_AGE_FRAMES) {
          pendingQueries.shift();
          deleteQuery(pending.query);
          discardedSamples += 1;
          continue;
        }
        // The queue is ordered, so an unanswered head means nothing behind it
        // can be reported yet either.
        return;
      }
      pendingQueries.shift();
      let elapsedNs: unknown;
      try {
        elapsedNs = gl.getQueryParameter(pending.query, gl.QUERY_RESULT);
      } catch {
        deleteQuery(pending.query);
        discardedSamples += 1;
        continue;
      }
      deleteQuery(pending.query);
      if (typeof elapsedNs !== 'number' || !Number.isFinite(elapsedNs)) {
        discardedSamples += 1;
        continue;
      }
      readySamples.push({
        kind: 'measured',
        method: 'timer-query',
        frameId: pending.frameId,
        lagFrames: frameSeq - pending.frameSeq,
        gpuMs: elapsedNs / 1e6,
      });
    }
  };

  /** Close an outstanding fallback interval at `atMs`. */
  const closeBound = (
    atMs: number,
    closedBy: 'loop-entry' | 'next-render',
  ): void => {
    const bound = pendingBound;
    if (bound === null) return;
    pendingBound = null;
    const gpuMs = atMs - bound.submitReturnMs;
    if (!Number.isFinite(gpuMs) || gpuMs < 0) {
      discardedSamples += 1;
      return;
    }
    readySamples.push({
      kind: 'bound',
      method: 'loop-bound',
      frameId: bound.frameId,
      lagFrames: Math.max(0, frameSeq - bound.frameSeq),
      gpuMs,
      closedBy,
    });
  };

  const setEnabled = (next: boolean): void => {
    if (disposed || next === enabled) return;
    enabled = next;
    if (!enabled) {
      dropInFlight(false);
      readySamples.length = 0;
      ext = null;
      return;
    }
    refreshExtension();
  };

  refreshExtension();

  return {
    beginFrame(): number {
      frameSeq += 1;
      frameId = frameSeq;
      if (!enabled || disposed) return frameId;

      // A frame that opens without its predecessor's bound having been closed by
      // a loop-entry report closes it here — wider, and labelled as such.
      if (pendingBound !== null) closeBound(now(), 'next-render');

      if (gl === null || ext === null) return frameId;
      checkDisjoint();
      if (gl.isContextLost()) return frameId;
      if (pendingQueries.length >= MAX_QUERIES_IN_FLIGHT) {
        skippedFrames += 1;
        return frameId;
      }
      let query: TimerQueryHandle | null = null;
      try {
        query = gl.createQuery();
        if (query === null) return frameId;
        gl.beginQuery(ext.timeElapsed, query);
      } catch {
        if (query !== null) deleteQuery(query);
        return frameId;
      }
      openQuery = query;
      openFrameId = frameId;
      return frameId;
    },

    endFrame(): void {
      if (!enabled || disposed) return;
      if (ext !== null && gl !== null) {
        if (openQuery === null) return;
        const query = openQuery;
        openQuery = null;
        try {
          gl.endQuery(ext.timeElapsed);
        } catch {
          deleteQuery(query);
          discardedSamples += 1;
          return;
        }
        pendingQueries.push({ query, frameId: openFrameId, frameSeq });
        return;
      }
      // Fallback: the interval starts the moment the submit returns.
      pendingBound = { frameId, frameSeq, submitReturnMs: now() };
    },

    noteLoopEntry(nowMs?: number): void {
      if (!enabled || disposed) return;
      closeBound(nowMs ?? now(), 'loop-entry');
    },

    setContext(next: TimerQueryContext | null): void {
      if (disposed) return;
      dropInFlight(false);
      readySamples.length = 0;
      gl = next;
      refreshExtension();
    },

    takeFrameTiming(): GpuFrameTiming | null {
      if (disposed) return null;
      if (enabled && ext !== null) {
        checkDisjoint();
        harvest();
      }
      return readySamples.shift() ?? null;
    },

    currentFrameId(): number {
      return frameId;
    },

    descriptor(): GpuTimingDescriptor | null {
      const current = method();
      return current === null ? null : GPU_TIMING_DESCRIPTORS[current];
    },

    state(): GpuTimingState {
      const current = method();
      return {
        enabled,
        timerQueryAvailable: ext !== null,
        method: current,
        descriptor: current === null ? null : GPU_TIMING_DESCRIPTORS[current],
        unavailableReason: unavailableReason(),
        currentFrameId: frameId,
        pendingQueries: pendingQueries.length + (openQuery === null ? 0 : 1),
        disjointEvents,
        discardedSamples,
        skippedFrames,
      };
    },

    isEnabled(): boolean {
      return enabled;
    },

    setEnabled,

    dispose(): void {
      if (disposed) return;
      dropInFlight(false);
      readySamples.length = 0;
      disposed = true;
      enabled = false;
      ext = null;
      gl = null;
    },
  };
}
