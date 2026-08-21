import type { ReactCommitSample } from './profileSessionRecords';

export type { ReactCommitSample } from './profileSessionRecords';

type ReactProfilerListener = (sample: ReactCommitSample) => void;

const listeners = new Set<ReactProfilerListener>();

/**
 * Publish one public React Profiler callback payload. The recorder is the only
 * expected subscriber, so this stays a tiny synchronous fan-out rather than a
 * second buffering layer.
 */
export function publishReactProfilerCommit(sample: ReactCommitSample): void {
  for (const listener of listeners) listener(sample);
}

/** Subscribe to React commit samples. Returns an unsubscribe. */
export function subscribeReactProfiler(
  listener: ReactProfilerListener,
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
