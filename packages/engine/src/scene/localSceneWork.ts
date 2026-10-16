import type { LocalScene } from './LocalScene';
import { createCacheScope } from '@repo/shared';

export interface LocalSceneWorkCounts {
  readonly ghostChildCandidateVisits: number;
  readonly ghostChildIndexVisits: number;
}
export interface LocalSceneWorkRecorder {
  snapshot(): LocalSceneWorkCounts;
  reset(): void;
  dispose(): void;
}
/** Internal producer token. Active is revoked when the last reader leaves. */
export interface NumericSourceWorkCounter {
  active: boolean;
  readonly values: Float64Array;
}
interface SourceWorkEntry {
  readonly counter: NumericSourceWorkCounter;
  readonly scope: ReturnType<typeof createCacheScope>;
  observers: number;
}
const owners = new WeakMap<object, SourceWorkEntry>();
const EMPTY: LocalSceneWorkCounts = Object.freeze({
  ghostChildCandidateVisits: 0,
  ghostChildIndexVisits: 0,
});

/** No owner fields or callbacks are read; foreign/unobserved owners are inert. */
export function captureLocalSceneWorkCounter(
  owner: object,
): NumericSourceWorkCounter | undefined {
  const counter = owners.get(owner)?.counter;
  return counter?.active ? counter : undefined;
}

/** One numeric entry per observed source. Each reader owns independent offsets. */
export function createLocalSceneWorkRecorder(
  owner: LocalScene,
): LocalSceneWorkRecorder {
  let entry = owners.get(owner);
  if (!entry) {
    const scope = createCacheScope();
    const counter = { active: true, values: new Float64Array(2) };
    scope.own(() => {
      counter.active = false;
      counter.values.fill(0);
    });
    entry = { scope, counter, observers: 0 };
    owners.set(owner, entry);
  }
  entry.observers++;
  let source: object | undefined = owner;
  let owned: SourceWorkEntry | undefined = entry;
  const offsets = new Float64Array(entry.counter.values);
  return {
    snapshot() {
      if (!owned || owned.scope.disposed) return EMPTY;
      const values = owned.counter.values;
      return {
        ghostChildCandidateVisits: values[0]! - offsets[0]!,
        ghostChildIndexVisits: values[1]! - offsets[1]!,
      };
    },
    reset() {
      if (owned && !owned.scope.disposed) offsets.set(owned.counter.values);
    },
    dispose() {
      const current = owned;
      if (!current) return;
      owned = undefined;
      if (--current.observers === 0) {
        if (source && owners.get(source) === current) owners.delete(source);
        current.scope.dispose();
      }
      source = undefined;
      offsets.fill(0);
    },
  };
}
