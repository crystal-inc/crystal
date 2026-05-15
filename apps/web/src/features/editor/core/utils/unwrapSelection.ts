import { unwrapContainer } from '@repo/engine/operations';
import { getParentingConfig } from '@repo/engine/nodes';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';

/**
 * Imperative action: unwrap the currently-selected section (if exactly one
 * section is selected). Mirrors `EditorCanvasContextMenu.handleUnwrap`.
 *
 * Safe to call from a module-level shortcut handler — reads graph, doc, and
 * selection imperatively via their singletons/stores.
 */
export function unwrapSelectedSection(): void {
  const { selectedIds, setSelection } = useSelectionStore.getState();
  if (selectedIds.size !== 1) return;

  const id = [...selectedIds][0]!;
  const graph = requireGraph();
  const node = graph.getNode(id);
  if (!node) return;
  if (!getParentingConfig(node).absorbsSiblingsOnPlace) return;

  const doc = getCurrentDoc();
  if (!doc) return;

  const parentId = node.parentId ?? null;
  const siblingIdsBefore = new Set(graph.getChildIds(parentId));

  doc.labeledTransact('Unwrap section', () => {
    const didUnwrap = unwrapContainer(graph, id);
    if (!didUnwrap) return;
    const promoted = graph.getChildIds(parentId).filter((cid) => !siblingIdsBefore.has(cid));
    if (promoted.length > 0) setSelection(promoted);
  });
}
