/**
 * When a node is removed from the scene graph, any id that survived in
 * per-user Zustand stores (`useSelectionStore`, `useEditingStore`) becomes a
 * dangling reference. Downstream consumers read those stores directly
 * (property panels, layer panel, canvas selection handles) and get confused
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
import { hasComponent } from '@repo/engine/nodes';
import { useSelectionStore } from '../stores/selection';
import { useEditingStore } from '../stores/editing';
import {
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

/** Whether the page still holds what a selected target names. */
export function selectionTargetResolves(
  scope: SelectionPruningScope,
  target: SceneTarget,
): boolean {
  if (target.kind === 'node') {
    const node = scope.sceneGraph.getNode(target.nodeId);
    if (node === undefined) return false;
    if (!hasComponent(node, 'instance')) return true;
  }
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
  const nextTargets = targets.filter((target) =>
    selectionTargetResolves(scope, target),
  );
  if (hierarchyChanged || nextTargets.length !== targets.length) {
    const surviving = restoreSceneSelection({
      targets: nextTargets,
    });
    const nextSelection = hierarchyChanged
      ? normalizeSceneSelection(surviving, scope.sceneGraph)
      : surviving;
    if (nextSelection.targets.size !== targets.length) {
      // Reconciliation updates membership; it is not a user reveal command.
      selection.setSelection(nextSelection.targets.values(), 'preview');
    }
  }
  if (
    selection.hoveredTarget &&
    !selectionTargetResolves(scope, selection.hoveredTarget)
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
      if (scope.isSelectionScope?.() === false || removed.length === 0) return;
      const removedSet = new Set(removed);
      const selection = useSelectionStore.getState();
      if (selection.editingPathId && removedSet.has(selection.editingPathId)) {
        selection.setEditingPathId(null);
      }

      // editing.nodeId: exit editing mode if the edited node was removed.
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
  const graphUnsubscribe = scope.sceneGraph.subscribeAll((_dirtyIds, batch) => {
    if (scope.isSelectionScope?.() === false) return;
    const nextVersion = scope.sceneGraph.getStructuralVersion();
    const hierarchyChanged = nextVersion !== structuralVersion;
    structuralVersion = nextVersion;
    // Position, size, rotation and skew cannot make an exact target disappear.
    // Avoid resolving every selected node (including its world affine) on each
    // drag update; structural and other component changes still reconcile.
    if (!hierarchyChanged && batch.transformOnly) return;
    reconcileExactTargets(scope, hierarchyChanged);
  });
  return () => {
    graphUnsubscribe();
    structureUnsubscribe();
  };
}
