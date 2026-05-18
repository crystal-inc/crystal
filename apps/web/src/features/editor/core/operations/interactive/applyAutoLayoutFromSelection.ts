import type { NodeId } from '@repo/engine/nodes';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { applyAutoLayout } from '@/features/editor/core/operations/applyAutoLayout';

/**
 * Interactive Shift+A behavior — reads from the selection store and delegates
 * to the canonical `applyAutoLayout` surface op (which handles all the per-node
 * branching: instance skip, frame toggle, primitive wrapping with inferred
 * layout). Updates the selection to the resulting frame(s).
 *
 * Note: not wrapped in `doc.labeledTransact` — labeledTransact is sync and
 * can't coalesce multi-await composition into one labeled undo step. Each
 * sub-op creates its own Yjs transaction. Fix is a separate refactor (make
 * labeledTransact async-aware).
 */
export async function applyAutoLayoutFromSelection(): Promise<void> {
  const { selectedIds, setSelection } = useSelectionStore.getState();
  if (selectedIds.size === 0) return;

  const result = await applyAutoLayout({ nodeIds: [...selectedIds] as NodeId[] });
  if (result.ok && result.data!.frameIds.length > 0) {
    setSelection(result.data!.frameIds);
  }
}
