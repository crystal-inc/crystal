import { useMemo, useSyncExternalStore } from 'react';
import {
  collectAggregatedBehaviorSteps,
  collectInstanceLayerBehaviorSteps,
  type AggregatedBehaviorRow,
} from '@/features/editor/core/operations/behavior/collectAggregatedBehavior';
import { removeBehaviorEntry } from '@/features/editor/core/operations/behavior/removeBehaviorEntry';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import type { PropertyPanelSelection } from '@/features/editor/ui/properties/propertyPanelRegistry';
import { isBehaviorEditable } from './useBehaviorEntries';
import { useReportedCommand } from './useReportedCommand';
import {
  collectSelectionSubtreeDependencies,
  createSceneDependencies,
} from '../engine/sceneDependencies';
import { createSceneDependencyTracker } from './sceneDependencies';
import { useSceneGraph, useScenePageId } from './useSelectedScene';
import { useSelectionActions } from './useSelection';
import { createInspectorWork, useInspectorWork } from './inspectorWork';

const NO_BEHAVIOR: readonly AggregatedBehaviorRow[] = [];

/**
 * Behavior listed for the selection as a whole, like Selection colors: a
 * container's descendants, a multi-selection's members, an instance's
 * component entries. Recomputed only when a change lands inside the selected
 * subtrees or a component source they render.
 */
export function useAggregatedBehavior(selection: PropertyPanelSelection): {
  readonly rows: readonly AggregatedBehaviorRow[];
  readonly pending: boolean;
  /** The last refused removal, shown inline until the next success. */
  readonly failure: string | null;
  /** Jump: select the row's owners. */
  select(row: AggregatedBehaviorRow): void;
  /** Warning-row remove: one removal per owner that is not inherited. */
  removeOwned(row: AggregatedBehaviorRow): void;
} {
  const doc = useWorkspaceDoc();
  const graph = useSceneGraph();
  const pageId = useScenePageId();
  const { setSelection } = useSelectionActions();
  const command = useReportedCommand(selection.key);
  const editable = isBehaviorEditable(selection);
  const { targets, nodeIds, key: selectionKey } = selection;
  // What the running walk reads. It starts from the selected subtrees and
  // grows as the walk records more (navigate targets, component sources), so
  // a change during a sliced walk is judged against everything read so far.
  const tracker = useMemo(
    () =>
      createSceneDependencyTracker(doc, graph, { ignorePositionOnly: true }),
    [graph, doc],
  );
  const revision = useSyncExternalStore(
    tracker.subscribe,
    tracker.getRevision,
    tracker.getRevision,
  );

  const aggregation = useMemo(
    () =>
      createInspectorWork(function* () {
        if (!graph || !pageId) return NO_BEHAVIOR;
        const dependencies = createSceneDependencies();
        collectSelectionSubtreeDependencies(
          graph,
          targets.map(({ target }) => target),
          dependencies,
        );
        tracker.adopt(dependencies, tracker.stamp());
        const single = targets.length === 1 ? targets[0]?.target : undefined;
        const scope = {
          pageId,
          graph,
          components: doc.componentIndex,
          dependencies,
        };
        return single?.kind === 'instance-layer'
          ? yield* collectInstanceLayerBehaviorSteps({
              ...scope,
              target: single,
            })
          : yield* collectAggregatedBehaviorSteps({
              ...scope,
              rootIds: nodeIds,
              includeRoots: targets.length > 1 || !editable,
            });
      }),
    // `selectionKey` is the exact ordered address of `targets` / `nodeIds`;
    // re-resolved target objects for the same addresses carry nothing the
    // tracker does not already cover, so their identity must not recompute.
    // `revision` restarts this work, keeping the last rows on screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tracker, doc, graph, pageId, selectionKey, editable],
  );
  const { value, pending } = useInspectorWork(aggregation, revision);
  const rows = value ?? NO_BEHAVIOR;

  return {
    rows,
    pending,
    failure: command.failure,
    select(row) {
      setSelection(row.owners.map((owner) => owner.target));
    },
    removeOwned(row) {
      const expectedWarning = row.warning;
      if (pending || row.inherited || !expectedWarning) return;
      for (const owner of row.owners) {
        if (owner.target.kind !== 'node') continue;
        void command.run((context) =>
          removeBehaviorEntry(
            { nodeId: owner.nodeId, entryId: owner.entryId, expectedWarning },
            context,
          ),
        );
      }
    },
  };
}
