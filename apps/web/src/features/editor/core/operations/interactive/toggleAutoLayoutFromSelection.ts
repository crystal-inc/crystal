import type { NodeId } from '@repo/engine/nodes';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { toggleAutoLayout } from '@/features/editor/core/operations/toggleAutoLayout';

/**
 * Interactive Shift+A behavior — reads from the selection store and delegates
 * to the canonical `toggleAutoLayout` surface op (which handles all the
 * per-cardinality branching). Updates the selection to the resulting frame(s).
 *
 * For programmatic use (AI bridge, tests), call `toggleAutoLayout({ nodeIds })`
 * directly — or `addAutoLayoutToFrame` / `removeAutoLayoutFromFrame` for pure
 * intent without toggling.
 *
 * Not wrapped in `doc.labeledTransact` — see the TODO on
 * `WorkspaceDoc.labeledTransact` for the async-aware fix.
 */
export async function toggleAutoLayoutFromSelection(): Promise<void> {
  const { selectedIds, setSelection } = useSelectionStore.getState();
  if (selectedIds.size === 0) return;

  const result = await toggleAutoLayout({ nodeIds: [...selectedIds] as NodeId[] });
  if (result.ok && result.data!.frameIds.length > 0) {
    setSelection(result.data!.frameIds);
  }
}
