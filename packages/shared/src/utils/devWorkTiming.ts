/**
 * Opt-in JS wall-time evidence for the development frame profiler. A recorder
 * owns a bounded buffer and must be disposed with its engine. This is telemetry,
 * not a cache: no document, node, or callback is retained in completed records.
 * Durations are inclusive; parentId identifies nested work, not extra cost.
 */
export interface DevWorkTiming {
  readonly id: number;
  readonly parentId: number | null;
  readonly stage: string;
  readonly startedMs: number;
  readonly durationMs: number;
  readonly outcome: 'completed' | 'threw';
  readonly details: Readonly<Record<string, string | number | boolean | null>>;
}

export interface DevWorkTimingBatch {
  readonly spans: readonly DevWorkTiming[];
  readonly dropped: number;
}

export interface DevWorkTimingRecorder {
  drain(): DevWorkTimingBatch;
  dispose(): void;
}

type Details = () => DevWorkTiming['details'];
type End = (outcome?: DevWorkTiming['outcome']) => void;
const noop: End = () => {};
const EMPTY_DETAILS: DevWorkTiming['details'] = Object.freeze({});
const EMPTY: DevWorkTimingBatch = Object.freeze({
  spans: Object.freeze([]),
  dropped: 0,
});
const MAX_SPANS = 2048;
const recorders = new Set<(span: DevWorkTiming) => void>();
let nextId = 0;
let currentId: number | null = null;

/** The composition root grants this capability only to a DEV profiler sink. */
export function createDevWorkTimingRecorder(
  accepts?: (span: DevWorkTiming) => boolean,
): DevWorkTimingRecorder {
  let spans: DevWorkTiming[] = [];
  let dropped = 0;
  let disposed = false;
  const receive = (span: DevWorkTiming): void => {
    if (disposed || (accepts && !accepts(span))) return;
    if (spans.length >= MAX_SPANS) {
      dropped += 1;
      return;
    }
    spans.push(span);
  };
  recorders.add(receive);
  return {
    drain() {
      if (spans.length === 0 && dropped === 0) return EMPTY;
      const batch = { spans, dropped };
      spans = [];
      dropped = 0;
      return batch;
    },
    dispose() {
      disposed = true;
      recorders.delete(receive);
      spans = [];
      dropped = 0;
    },
  };
}

/**
 * Asynchronous elapsed time (e.g. queue wait), never a synchronous CPU scope.
 * A late completion can reach only the recorders alive at its start. Starting
 * another recording cannot inherit a previous gesture's unfinished work.
 */
export function startDevWorkTiming(stage: string, details?: Details): End {
  if (recorders.size === 0) return noop;
  const id = ++nextId;
  const parentId = currentId;
  const startedMs = performance.now();
  const metadata = details ? Object.freeze({ ...details() }) : EMPTY_DETAILS;
  const recipients = [...recorders];
  let ended = false;
  return (outcome = 'completed') => {
    if (ended) return;
    ended = true;
    if (!recipients.some((receive) => recorders.has(receive))) return;
    const span: DevWorkTiming = {
      id,
      parentId,
      stage,
      startedMs,
      durationMs: performance.now() - startedMs,
      outcome,
      details: metadata,
    };
    for (const receive of recipients) receive(span);
  };
}

/** Synchronous inclusive wall time. Return values and thrown errors pass through. */
export function measureDevWork<T>(
  stage: string,
  work: () => T,
  details?: Details,
): T {
  if (recorders.size === 0) return work();
  const parentId = currentId;
  const end = startDevWorkTiming(stage, details);
  currentId = nextId;
  let outcome: DevWorkTiming['outcome'] = 'threw';
  try {
    const result = work();
    outcome = 'completed';
    return result;
  } finally {
    currentId = parentId;
    end(outcome);
  }
}
