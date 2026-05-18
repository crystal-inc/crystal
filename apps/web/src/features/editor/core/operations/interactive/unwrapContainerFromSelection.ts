import type { NodeId } from '@repo/engine/nodes';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { unwrapContainer } from '@/features/editor/core/operations/unwrapContainer';

/**
 * Interactive Cmd+Backspace behavior — reads from the selection store and
 * delegates to the canonical unwrapContainer op. Wraps the multi-unwrap in
 * a single `labeledTransact('Ungroup', …)` so the whole batch is one undo
 * step, and sets selection to the promoted children. For programmatic use
 * (AI bridge, tests), call unwrapContainer({ nodeIds }) directly inside your
 * own transaction boundary.
 */
export function unwrapContainerFromSelection(): void {
  const { selectedIds, setSelection } = useSelectionStore.getState();
  if (selectedIds.size === 0) return;
  const doc = getCurrentDoc();
  if (!doc) return;

  doc.labeledTransact('Ungroup', async () => {
    const result = await unwrapContainer({ nodeIds: [...selectedIds] as NodeId[] });
    if (result.ok && result.data!.childIds.length > 0) {
      setSelection(result.data!.childIds);
    }
  });
}
