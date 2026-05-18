import type { NodeId } from '@repo/engine/nodes';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { wrapInContainer } from '@/features/editor/core/operations/wrapInContainer';

/**
 * Interactive "Wrap in frame / section" behavior — reads from the selection
 * store and delegates to the canonical wrapInContainer op, then sets selection
 * to the new container.
 *
 * Note: not wrapped in `doc.labeledTransact` — see toggleAutoLayoutFromSelection
 * for the labeledTransact + async-fn limitation. Pre-existing pattern.
 */
export async function wrapInContainerFromSelection(type: 'frame' | 'section' = 'frame'): Promise<void> {
  const { selectedIds, setSelection } = useSelectionStore.getState();
  if (selectedIds.size === 0) return;

  const result = await wrapInContainer({ nodeIds: [...selectedIds] as NodeId[], type });
  if (result.ok) {
    setSelection([result.data!.containerId]);
  }
}
