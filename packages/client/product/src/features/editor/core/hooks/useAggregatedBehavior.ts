import { useLayoutEffect, useMemo, useSyncExternalStore } from 'react';
import type { SceneGraph } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { useFocusTwinReport } from '@/features/focus-mode/core/hooks/useFocusTwinReport';
import {
  collectAggregatedBehavior,
  collectInstanceLayerBehavior,
  type AggregatedBehaviorRow,
} from '@/features/editor/core/operations/behavior/collectAggregatedBehavior';
import {
  createBehaviorDependencies,
  isBehaviorComponentChangeAffected,
  isBehaviorScopeAffected,
  type BehaviorDependencies,
} from '@/features/editor/core/operations/behavior/behaviorScope';
import { removeBehaviorEntry } from '@/features/editor/core/operations/behavior/removeBehaviorEntry';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import type { PropertyPanelSelection } from '@/features/editor/ui/properties/propertyPanelRegistry';
import { isBehaviorEditable } from './useBehaviorEntries';
import { useBehaviorCommand } from './useBehaviorCommand';
import { useSceneGraph, useScenePageId } from './useSelectedScene';
import { useSelectionActions } from './useSelection';

/**
 * Subscription state for one graph: a revision that moves only when a change
 * lands inside what the last aggregation read. It reads its OWN change reader,
 * never the graph's shared journal. Not a cache: the dependency sets are
 * replaced by every aggregation and released with the subscription.
 */
function createBehaviorScopeTracker(
  graph: SceneGraph | null,
  doc: WorkspaceDoc,
) {
  let revision = 0;
  // What the COMMITTED rows read. A render collects into its own sets; only a
  // committed render adopts them, so a discarded render cannot replace them.
  let dependencies = createBehaviorDependencies();
  let collectedVersion = -1;
  let invalidateCurrent: (() => void) | null = null;
  return {
    getRevision: () => revision,
    /** The graph version an aggregation about to run will read. */
    currentVersion: () => graph?.getVersion() ?? -1,
    /** Called from the commit of the render that collected `collected`. */
    adopt(collected: BehaviorDependencies, version: number) {
      dependencies = collected;
      collectedVersion = version;
      // A change between that render and its commit was judged against the
      // previous sets; re-read rather than trust it.
      if (graph && invalidateCurrent && graph.getVersion() !== version) {
        invalidateCurrent();
      }
    },
    subscribe(notify: () => void) {
      if (!graph) return () => {};
      const invalidate = () => {
        revision += 1;
        notify();
      };
      invalidateCurrent = invalidate;
      const reader = graph.createChangeReader();
      const stopGraph = graph.subscribeAll(() => {
        const changes = reader.read();
        if (
          changes.size > 0 &&
          isBehaviorScopeAffected(graph, dependencies, changes.keys())
        ) {
          invalidate();
        }
      });
      // A source swap or a set added / removed re-resolves instance layers.
      const stopIndex = doc.componentRegistry.subscribeComponentIndex(
        (change) => {
          if (isBehaviorComponentChangeAffected(graph, dependencies, change)) {
            invalidate();
          }
        },
      );
      // Cover changes between the aggregation and this subscription.
      if (graph.getVersion() !== collectedVersion) invalidate();
      return () => {
        if (invalidateCurrent === invalidate) invalidateCurrent = null;
        stopGraph();
        stopIndex();
        reader.dispose();
      };
    },
  };
}

/**
 * Behavior listed for the selection as a whole, like Selection colors: a
 * container's descendants, a multi-selection's members, an instance's
 * component entries. Recomputed only when a change lands inside the selected
 * subtrees or a component source they render.
 */
export function useAggregatedBehavior(selection: PropertyPanelSelection): {
  readonly rows: readonly AggregatedBehaviorRow[];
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
  const { diagnostics } = useFocusTwinReport();
  const { setSelection } = useSelectionActions();
  const command = useBehaviorCommand(selection.key);
  const editable = isBehaviorEditable(selection);
  const { targets, nodeIds, key: selectionKey } = selection;
  const tracker = useMemo(
    () => createBehaviorScopeTracker(graph, doc),
    [graph, doc],
  );
  const revision = useSyncExternalStore(
    tracker.subscribe,
    tracker.getRevision,
    tracker.getRevision,
  );

  const collected = useMemo(() => {
    void revision;
    const dependencies = createBehaviorDependencies();
    const version = tracker.currentVersion();
    const collect = (): readonly AggregatedBehaviorRow[] => {
      if (!graph || !pageId) return [];
      const single = targets.length === 1 ? targets[0] : undefined;
      if (single?.target.kind === 'instance-layer') {
        return collectInstanceLayerBehavior({
          pageId,
          graph,
          components: doc.componentIndex,
          layer: single,
          diagnostics,
          dependencies,
        });
      }
      return collectAggregatedBehavior({
        pageId,
        graph,
        components: doc.componentIndex,
        rootIds: nodeIds,
        includeRoots: targets.length > 1 || !editable,
        diagnostics,
        dependencies,
      });
    };
    return { rows: collect(), dependencies, version };
    // `selectionKey` is the exact ordered address of `targets` / `nodeIds`;
    // re-resolved target objects for the same addresses carry nothing the
    // tracker does not already cover, so their identity must not recompute.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    tracker,
    revision,
    doc,
    graph,
    pageId,
    selectionKey,
    editable,
    diagnostics,
  ]);
  useLayoutEffect(
    () => tracker.adopt(collected.dependencies, collected.version),
    [tracker, collected],
  );
  const { rows } = collected;

  return {
    rows,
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
