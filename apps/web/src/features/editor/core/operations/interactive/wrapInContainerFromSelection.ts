import type { NodeId } from '@repo/engine/nodes';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { wrapInContainer } from '@/features/editor/core/operations/wrapInContainer';

/**
 * Interactive "Wrap in frame / section" behavior — reads from the selection
 * store and delegates to the canonical wrapInContainer op. Wraps in a
 * `labeledTransact` named after the container type and sets selection to the
 * new container. For programmatic use (AI bridge, tests), call
 * wrapInContainer({ nodeIds, type }) directly inside your own transaction.
 */
export function wrapInContainerFromSelection(type: 'frame' | 'section' = 'frame'): void {
  const { selectedIds, setSelection } = useSelectionStore.getState();
  if (selectedIds.size === 0) return;
  const doc = getCurrentDoc();
  if (!doc) return;

  const label = type === 'section' ? 'Wrap in section' : 'Wrap in frame';
  doc.labeledTransact(label, async () => {
    const result = await wrapInContainer({ nodeIds: [...selectedIds] as NodeId[], type });
    if (result.ok) {
      setSelection([result.data!.containerId]);
    }
  });
}
