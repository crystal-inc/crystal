import { useLayoutEffect, useMemo, useSyncExternalStore } from 'react';
import {
  collectAggregatedBehaviorSteps,
  collectInstanceLayerBehaviorSteps,
  type AggregatedBehaviorRow,
} from '@/features/editor/core/operations/behavior/collectAggregatedBehavior';
import { removeBehaviorEntry } from '@/features/editor/core/operations/behavior/removeBehaviorEntry';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import type { PropertyPanelSelection } from '@/features/editor/ui/properties/propertyPanelRegistry';
import { isBehaviorEditable } from './useBehaviorEntries';
import { useBehaviorCommand } from './useBehaviorCommand';
import { createSceneDependencies } from '../engine/sceneDependencies';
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
  const command = useBehaviorCommand(selection.key);
  const editable = isBehaviorEditable(selection);
  const { targets, nodeIds, key: selectionKey } = selection;
  // What the COMMITTED rows read. A render collects into its own set; only a
  // committed render adopts it, so a discarded render cannot replace it.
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

  const aggregation = useMemo(() => {
    void revision;
    return createInspectorWork(
      function* () {
        const dependencies = createSceneDependencies();
        const stamp = tracker.stamp();
        let rows = NO_BEHAVIOR;
        if (graph && pageId) {
          const single = targets.length === 1 ? targets[0] : undefined;
          const scope = {
            pageId,
            graph,
            components: doc.componentIndex,
            dependencies,
          };
          rows =
            single?.target.kind === 'instance-layer'
              ? yield* collectInstanceLayerBehaviorSteps({
                  ...scope,
                  layer: single,
                })
              : yield* collectAggregatedBehaviorSteps({
                  ...scope,
                  rootIds: nodeIds,
                  includeRoots: targets.length > 1 || !editable,
                });
        }
        return { rows, dependencies, stamp };
      },
      () => `${graph?.getVersion()}:${doc.componentRegistry.getRevision()}`,
    );
    // `selectionKey` is the exact ordered address of `targets` / `nodeIds`;
    // re-resolved target objects for the same addresses carry nothing the
    // tracker does not already cover, so their identity must not recompute.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tracker, revision, doc, graph, pageId, selectionKey, editable]);
  const collected = useInspectorWork(aggregation);
  useLayoutEffect(() => {
    if (collected) tracker.adopt(collected.dependencies, collected.stamp);
  }, [tracker, collected]);
  const rows = collected?.rows ?? NO_BEHAVIOR;

  return {
    rows,
    pending: collected === undefined,
    failure: command.failure,
    select(row) {
      setSelection(row.owners.map((owner) => owner.target));
    },
    removeOwned(row) {
      if (row.inherited) return;
      for (const owner of row.owners) {
        if (owner.target.kind !== 'node') continue;
        void command.run((context) =>
          removeBehaviorEntry(
            { nodeId: owner.nodeId, entryId: owner.entryId },
            context,
          ),
        );
      }
    },
  };
}
