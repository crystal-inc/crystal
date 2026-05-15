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
 */
export function unwrapSection(
  doc: WorkspaceDoc,
  graph: SceneGraphLike,
  id: string,
  setSelection: (ids: string[]) => void,
): void {
  const node = graph.getNode(id);
  if (!node) return;
  if (!getParentingConfig(node).absorbsSiblingsOnPlace) return;

  const parentId = node.parentId ?? null;
  const siblingIdsBefore = new Set(graph.getChildIds(parentId));

  let didUnwrap = false;
  doc.labeledTransact('Unwrap section', () => {
    didUnwrap = unwrapContainer(graph, id);
  });

  if (!didUnwrap) return;

  const promoted = graph.getChildIds(parentId).filter((cid) => !siblingIdsBefore.has(cid));
  if (promoted.length > 0) setSelection(promoted);
}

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
  const doc = getCurrentDoc();
  if (!doc) return;

  unwrapSection(doc, graph, id, (ids) => setSelection(ids));
}
