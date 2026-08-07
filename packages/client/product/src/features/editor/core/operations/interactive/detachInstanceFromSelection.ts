import { hasComponent, type NodeId } from '@repo/engine/nodes';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { detachInstance } from '@/features/editor/core/operations/component-nodes/detachInstance';

/**
 * Interactive ⌥⌘B behavior — detach whatever instances the selection holds.
 * The keyboard entry point, so it reads the selection itself and tolerates a
 * selection holding other things: a shortcut fires on whatever the user had
 * selected, not on a set someone curated for it.
 *
 * The canonical op wraps EACH detach in its own labeled workspace action, so a
 * multi-instance selection lands as one undo entry per instance.
 */
export async function detachInstanceFromSelection(): Promise<void> {
  const { selectedIds } = useSelectionStore.getState();
  if (selectedIds.size === 0) return;
  const graph = requireGraph();

  for (const id of selectedIds) {
    const node = graph.getNode(id);
    if (!node || !hasComponent(node, 'instance')) continue;
    await detachInstance({ instanceId: id as NodeId });
  }
}
