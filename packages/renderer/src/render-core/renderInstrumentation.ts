/**
 * DEV-tools instrumentation bus for the OFF-the-render() costs the per-frame
 * metrics read-back can't see — worker-pool activity (SDF/MSDF font bakes) and
 * the off-thread image decode. The render-core profiler v2 reads these to draw
 * its "threads / workers" lanes (so "the font worker is backed up" or "image
 * decode queue is deep" is visible), alongside the wasm per-pass µs and the
 * TS-engine per-stage timings the engine sink supplies.
 *
 * This is a tiny module-level COUNTER bus, not a pub/sub: the producers
 * (`sdfWorkerPool.generate`, the engine's off-thread decode) call the `report*`
 * functions, which mutate a module-level {@link InstrumentationState}; the
 * profiler polls {@link readInstrumentation} at its ~10Hz refresh. No
 * subscription / fan-out — the profiler already has a refresh tick, so a pull is
 * cheaper than pushing every bake/decode through a listener set.
 *
 * Everything here is PURE bookkeeping (no DOM, no Performance API beyond the
 * caller-supplied durations) so the reducer tests pin the queue/active math
 * against synthetic report sequences. Zero-cost when nothing reports: the
 * producers call the `report*` hooks unconditionally (cheap counter writes), and
 * a session with no profiler open simply never reads the snapshot.
 */

/** A point-in-time snapshot of worker + decode activity (read by the profiler). */
export interface InstrumentationSnapshot {
  /** SDF/MSDF font-bake worker pool. */
  fontWorker: WorkerLaneSnapshot;
  /** Off-thread image decode (`createImageBitmap` + pixel read-back). */
  imageDecode: WorkerLaneSnapshot;
  /** `apply_deltas` rejections (render-core-audit P0 #19). */
  deltaErrors: DeltaErrorSnapshot;
}

/**
 * Tally of `apply_deltas` status codes < 0 this session — the render-core-audit
 * P0 #19 status-code contract. Deliberately NOT shaped like {@link WorkerLaneSnapshot}
 * (there's no "in flight" concept for a synchronous FFI call); it's a plain
 * since-session counter plus the most recent rejection's context, for the
 * profiler to surface alongside the `console.error` `RenderCoreCanvasEngine`
 * already emits.
 */
export interface DeltaErrorSnapshot {
  /** Rejections since page load (never reset by {@link resetInstrumentation} —
   *  a rejected delta is a correctness event, not a per-window perf stat). */
  count: number;
  /** The most recent rejection's status code, or `0` if none yet. */
  lastCode: number;
  /** The most recent rejection's `DeltaError` variant name (mirrors the Rust
   *  `deltaApplyStatusName` mapping), or `''` if none yet. */
  lastReason: string;
  /** Whether the most recently rejected buffer was a BULK (vs incremental). */
  lastWasBulk: boolean;
}

/** One async-work lane: in-flight + queued depth + completion stats. */
export interface WorkerLaneSnapshot {
  /** Tasks currently in flight (enqueued, not yet completed). */
  active: number;
  /** Peak `active` observed since the last {@link resetInstrumentation}. */
  peakActive: number;
  /** Tasks completed since the last reset. */
  completed: number;
  /** Duration (ms) of the most recently completed task (`0` if none yet). */
  lastDurationMs: number;
  /** Max completed-task duration (ms) since the last reset. */
  maxDurationMs: number;
}

interface MutableLane {
  active: number;
  peakActive: number;
  completed: number;
  lastDurationMs: number;
  maxDurationMs: number;
}

function emptyLane(): MutableLane {
  return { active: 0, peakActive: 0, completed: 0, lastDurationMs: 0, maxDurationMs: 0 };
}

function emptyDeltaErrors(): DeltaErrorSnapshot {
  return { count: 0, lastCode: 0, lastReason: '', lastWasBulk: false };
}

const state = {
  fontWorker: emptyLane(),
  imageDecode: emptyLane(),
};

const deltaErrorState: DeltaErrorSnapshot = emptyDeltaErrors();

type LaneKey = keyof typeof state;

/** Mark one task ENQUEUED on `lane` (bumps `active` + tracks the peak). */
function enqueue(lane: MutableLane): void {
  lane.active += 1;
  if (lane.active > lane.peakActive) lane.peakActive = lane.active;
}

/**
 * Mark one task COMPLETE on `lane` with its `durationMs`. Decrements `active`
 * (clamped at 0 — a completion can never drive it negative even if a matching
 * enqueue was missed), bumps the completed count, and records the last + max
 * duration.
 */
function complete(lane: MutableLane, durationMs: number): void {
  lane.active = Math.max(0, lane.active - 1);
  lane.completed += 1;
  const d = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 0;
  lane.lastDurationMs = d;
  if (d > lane.maxDurationMs) lane.maxDurationMs = d;
}

/** Report an SDF/MSDF font-bake ENQUEUED on the worker pool. */
export function reportFontBakeEnqueued(): void {
  enqueue(state.fontWorker);
}

/** Report an SDF/MSDF font-bake COMPLETE with its wall-clock duration (ms). */
export function reportFontBakeComplete(durationMs: number): void {
  complete(state.fontWorker, durationMs);
}

/** Report an off-thread image decode ENQUEUED. */
export function reportImageDecodeEnqueued(): void {
  enqueue(state.imageDecode);
}

/** Report an off-thread image decode COMPLETE with its wall-clock duration (ms). */
export function reportImageDecodeComplete(durationMs: number): void {
  complete(state.imageDecode, durationMs);
}

/**
 * Report an `apply_deltas` rejection (a negative status code — render-core-audit
 * P0 #19). Called by `RenderCoreCanvasEngine`'s recovery ladder alongside its
 * `console.error`, so the profiler can surface "a delta was rejected this
 * session" without re-deriving it from console output.
 */
export function reportDeltaApplyError(code: number, reason: string, wasBulk: boolean): void {
  deltaErrorState.count += 1;
  deltaErrorState.lastCode = code;
  deltaErrorState.lastReason = reason;
  deltaErrorState.lastWasBulk = wasBulk;
}

/** Read a deep copy of the current instrumentation state (safe to retain). */
export function readInstrumentation(): InstrumentationSnapshot {
  return {
    fontWorker: { ...state.fontWorker },
    imageDecode: { ...state.imageDecode },
    deltaErrors: { ...deltaErrorState },
  };
}

/**
 * Reset the completion counters + peaks + durations to zero, KEEPING the live
 * `active` count (in-flight tasks haven't finished — zeroing them would make a
 * completion underflow). The profiler resets per-window so the peak/completed
 * figures are window-local, not since-page-load. Optional `lane` resets just one.
 */
export function resetInstrumentation(lane?: LaneKey): void {
  const lanes: LaneKey[] = lane ? [lane] : ['fontWorker', 'imageDecode'];
  for (const k of lanes) {
    const l = state[k];
    l.peakActive = l.active;
    l.completed = 0;
    l.lastDurationMs = 0;
    l.maxDurationMs = 0;
  }
}
