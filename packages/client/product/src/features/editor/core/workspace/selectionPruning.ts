/**
 * When a node is removed from the scene graph, any id that survived in
 * per-user Zustand stores (`useSelectionStore`, `useEditingStore`) becomes a
 * dangling reference. Downstream consumers read those stores directly —
 * property panels, layer panel, canvas selection handles — and get confused
 * when the id they see doesn't resolve to a live node.
 *
 * The scene graph itself won't prune these: per-user session state doesn't
 * live in the Y.Doc. Instead we subscribe to the graph's structure events
 * and prune in a small dedicated helper.
 *
 * Attached per-page in `useBootstrapWorkspace` on page attach, detached on
 * page switch / doc destroy. Also called from tests via
 * `installFreshGraphWithPruning` so invariant suites see the same behavior
 * production does.
 */

import {
  resolveSceneTarget,
  type ComponentIndexReader,
  type SceneTarget,
} from '@repo/engine/scene';
import type { SceneGraph } from '@repo/workspace';
import { useSelectionStore } from '../stores/selection';
import { useEditingStore } from '../stores/editing';
import {
  captureSceneSelection,
  normalizeSceneSelection,
  restoreSceneSelection,
  sceneSelectionTargets,
} from '../selection/sceneSelection';

/**
 * Page-qualified inputs needed to reconcile exact instance-layer paths through
 * the canonical Engine resolver.
 */
export interface SelectionPruningScope {
  readonly pageId: string;
  readonly sceneGraph: SceneGraph;
  readonly components: ComponentIndexReader;
  readonly isSelectionScope?: () => boolean;
}

function targetResolves(
  scope: SelectionPruningScope,
  target: SceneTarget,
): boolean {
  return (
    resolveSceneTarget({
      pageId: scope.pageId,
      graph: scope.sceneGraph,
      components: scope.components,
      target,
    }) !== undefined
  );
}

function reconcileExactTargets(
  scope: SelectionPruningScope,
  hierarchyChanged: boolean,
): void {
  const selection = useSelectionStore.getState();
  const targets = sceneSelectionTargets(selection.selection);
  const nextTargets = targets.filter((target) => targetResolves(scope, target));
  if (hierarchyChanged || nextTargets.length !== targets.length) {
    const surviving = restoreSceneSelection({
      targets: nextTargets,
      primaryKey: selection.selection.primaryKey,
    });
    const nextSelection = hierarchyChanged
      ? normalizeSceneSelection(surviving, scope.sceneGraph)
      : surviving;
    if (nextSelection.targets.size !== targets.length) {
      // Graph reconciliation preserves history-owned primary and creation state.
      selection.restoreSelection(captureSceneSelection(nextSelection));
    }
  }
  if (
    selection.hoveredTarget &&
    !targetResolves(scope, selection.hoveredTarget)
  ) {
    selection.setHovered(null);
  }
}

/**
 * Subscribe to scene changes and prune dangling exact targets plus concrete
 * editing ids. Returns an unsubscribe function.
 */
export function attachSelectionPruning(
  scope: SelectionPruningScope,
): () => void {
  const structureUnsubscribe = scope.sceneGraph.subscribeStructure(
    ({ removed }) => {
      if (removed.length === 0) return;
      const removedSet = new Set(removed);
      const selection = useSelectionStore.getState();
      if (selection.editingPathId && removedSet.has(selection.editingPathId)) {
        selection.setEditingPathId(null);
      }

      // editing.nodeId — exit editing mode if the edited node was removed.
      // Silent: the external action that removed the node already owns the
      // undo entry; stacking a separate "Exit editing" entry on top would
      // create undo noise (and on cmd+z would re-enter editing on a
      // mid-removal node).
      const editing = useEditingStore.getState();
      if (editing.nodeId && removedSet.has(editing.nodeId)) {
        editing.exitEditingSilently();
      }
    },
  );
  let structuralVersion = scope.sceneGraph.getStructuralVersion();
  const graphUnsubscribe = scope.sceneGraph.subscribeAll(() => {
    if (scope.isSelectionScope?.() === false) return;
    const nextVersion = scope.sceneGraph.getStructuralVersion();
    const hierarchyChanged = nextVersion !== structuralVersion;
    structuralVersion = nextVersion;
    reconcileExactTargets(scope, hierarchyChanged);
  });
  return () => {
    graphUnsubscribe();
    structureUnsubscribe();
  };
}
