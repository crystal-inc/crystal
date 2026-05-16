import type { WorkspaceDoc } from '@repo/workspace';
import type { VariableChangedEvent, SubscriptionOptions } from '@repo/workspace/surface';
import { makeStream } from './scene';

export function createVariableEvents(doc: WorkspaceDoc) {
  return {
    variableChanged(opts: SubscriptionOptions = {}): AsyncIterable<VariableChangedEvent> {
      return makeStream<VariableChangedEvent>(opts.signal, (push) => {
        // VariableStore.subscribe fires with no args on every change.
        // We emit a coarse 'changed' event per set + path pair visible in the store.
        // Granular add/remove differentiation is deferred to a future iteration.
        let prevSets = new Map<string, Set<string>>();

        const snapshot = () => {
          const result = new Map<string, Set<string>>();
          for (const [setId, set] of doc.variableStore.getSets()) {
            result.set(setId, new Set(Object.keys(set.variables)));
          }
          return result;
        };

        // Seed the initial snapshot so the first change computes a diff.
        prevSets = snapshot();

        return doc.variableStore.subscribe(() => {
          const nextSets = snapshot();

          // Detect added variables
          for (const [setId, paths] of nextSets) {
            const prevPaths = prevSets.get(setId) ?? new Set<string>();
            for (const path of paths) {
              if (!prevPaths.has(path)) {
                push({ kind: 'variableChanged', setId, path, changeType: 'added' });
              }
            }
          }

          // Detect removed variables
          for (const [setId, prevPaths] of prevSets) {
            const nextPaths = nextSets.get(setId) ?? new Set<string>();
            for (const path of prevPaths) {
              if (!nextPaths.has(path)) {
                push({ kind: 'variableChanged', setId, path, changeType: 'removed' });
              }
            }
          }

          // Detect changed variables (path present in both, but version bumped)
          // Since VariableStore only tells us "something changed" (no per-path diff),
          // we emit 'changed' for all paths in sets that the store touched.
          for (const [setId, nextPaths] of nextSets) {
            const prevPaths = prevSets.get(setId) ?? new Set<string>();
            for (const path of nextPaths) {
              if (prevPaths.has(path)) {
                push({ kind: 'variableChanged', setId, path, changeType: 'changed' });
              }
            }
          }

          prevSets = nextSets;
        });
      });
    },
  };
}
