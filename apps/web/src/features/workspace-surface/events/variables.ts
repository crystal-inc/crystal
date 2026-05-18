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

          // Detect changed variables (path present in both, but version bumped).
          //
          // TODO(variable-events-precision): VariableStore currently only signals
          // "something in this set changed" with no per-path diff. We compensate by
          // emitting 'changed' for EVERY path in any set the store touched — which
          // over-emits when only one path actually changed.
          //
          // Fix path: extend VariableStore (in @repo/engine/variables) to publish a
          // per-transaction list of modified paths. Subscribers can then filter
          // accurately and downstream consumers (plugins / agents listening via
          // surface.events.variableChanged) won't get false positives.
          //
          // Until then, this loop emits 'changed' broadly — correct in the sense
          // that "at least these paths might be affected", but noisy.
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
