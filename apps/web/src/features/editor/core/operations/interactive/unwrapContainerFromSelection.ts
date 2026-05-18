import type { NodeId } from '@repo/engine/nodes';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { unwrapContainer } from '@/features/editor/core/operations/unwrapContainer';

/**
 * Interactive Cmd+Backspace behavior — reads from the selection store and
 * delegates to the canonical unwrapContainer op, then sets selection to the
 * promoted children.
 *
 * Note: not wrapped in `doc.labeledTransact` — see toggleAutoLayoutFromSelection
 * for the labeledTransact + async-fn limitation. Pre-existing pattern.
 */
export async function unwrapContainerFromSelection(): Promise<void> {
  const { selectedIds, setSelection } = useSelectionStore.getState();
  if (selectedIds.size === 0) return;

  const result = await unwrapContainer({ nodeIds: [...selectedIds] as NodeId[] });
  if (result.ok && result.data!.childIds.length > 0) {
    setSelection(result.data!.childIds);
  }
}
