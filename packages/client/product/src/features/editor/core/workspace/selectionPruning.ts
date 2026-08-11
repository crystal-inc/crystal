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

import type { SceneGraph } from '@repo/workspace';
import { useSelectionStore } from '../stores/selection';
import { useEditingStore } from '../stores/editing';
import { sceneSelectionTargets } from '../selection/sceneSelection';

/**
 * Subscribe to scene-graph structure changes and prune dangling ids out of
 * the selection + editing stores. Returns an unsubscribe function.
 */
export function attachSelectionPruning(sceneGraph: SceneGraph): () => void {
  return sceneGraph.subscribeStructure(({ removed }) => {
    if (removed.length === 0) return;
    const removedSet = new Set(removed);
    const selection = useSelectionStore.getState();

    const targets = sceneSelectionTargets(selection.selection);
    const nextTargets = targets.filter((target) =>
      target.kind === 'node'
        ? !removedSet.has(target.nodeId)
        : !removedSet.has(target.instanceId),
    );
    if (nextTargets.length !== targets.length) {
      selection.setSelection(nextTargets);
    }

    const hoveredRootId =
      selection.hoveredTarget?.kind === 'node'
        ? selection.hoveredTarget.nodeId
        : selection.hoveredTarget?.instanceId;
    if (hoveredRootId && removedSet.has(hoveredRootId)) {
      selection.setHovered(null);
    }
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
  });
}
