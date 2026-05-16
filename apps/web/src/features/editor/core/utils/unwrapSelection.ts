import { unwrapContainer } from '@repo/engine/operations';
import { getParentingConfig } from '@repo/engine/nodes';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';

/**
 * Core unwrap logic shared by the keyboard-shortcut path and the context-menu
 * path. Takes resolved dependencies so either caller can supply them however
 * it likes (imperatively via store singletons, or reactively via hooks).
 *
 * Guards on `parenting.unwrappable` — only node types that explicitly opt in
 * (currently: section) support this gesture. Decoupled from
 * `absorbsSiblingsOnPlace`, which governs sibling-capture on placement and is
 * a distinct concept.
 */
export function unwrapNode(
  doc: WorkspaceDoc,
  graph: SceneGraphLike,
  id: string,
  setSelection: (ids: string[]) => void,
): void {
  const node = graph.getNode(id);
  if (!node) return;
  if (!getParentingConfig(node).unwrappable) return;

  let promoted: string[] | null = null;
  doc.labeledTransact('Unwrap', () => {
    promoted = unwrapContainer(graph, id);
  });

  if (!promoted) return;
  // `promoted` is string[] here — TypeScript doesn't see through labeledTransact's
  // synchronous callback, so we help the narrowing with an explicit cast.
  const promotedIds = promoted as string[];
  if (promotedIds.length > 0) setSelection(promotedIds);
}

/**
 * Imperative action: unwrap the currently-selected node (if exactly one
 * unwrappable node is selected). Mirrors `EditorCanvasContextMenu.handleUnwrap`.
 *
 * Safe to call from a module-level shortcut handler — reads graph, doc, and
 * selection imperatively via their singletons/stores.
 */
export function unwrapSelectedNode(): void {
  const { selectedIds, setSelection } = useSelectionStore.getState();
  if (selectedIds.size !== 1) return;

  const id = [...selectedIds][0]!;
  const graph = requireGraph();
  const doc = getCurrentDoc();
  if (!doc) return;

  unwrapNode(doc, graph, id, (ids) => setSelection(ids));
}
