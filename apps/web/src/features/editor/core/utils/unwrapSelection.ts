import { unwrapContainer as engineUnwrapContainer } from '@repo/engine/operations';
import { getParentingConfig } from '@repo/engine/nodes';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';

/**
 * High-level unwrap: wraps the engine's `unwrapContainer` primitive with
 * `doc.labeledTransact` for one-step undo and updates selection to the
 * promoted children. Shared by the keyboard-shortcut path and the
 * canvas-context-menu path.
 *
 * Guards on `parenting.unwrappable` — only node types that explicitly opt in
 * (currently: section) support this gesture.
 */
export function unwrapContainer(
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
    promoted = engineUnwrapContainer(graph, id);
  });

  if (!promoted) return;
  // `promoted` is string[] here — TypeScript doesn't see through labeledTransact's
  // synchronous callback, so we help the narrowing with an explicit cast.
  const promotedIds = promoted as string[];
  if (promotedIds.length > 0) setSelection(promotedIds);
}

/**
 * Imperative action: unwrap the currently-selected node (if exactly one
 * unwrappable node is selected). Reads graph, doc, and selection
 * imperatively via their singletons/stores — safe to call from a
 * module-level shortcut handler.
 */
export function unwrapSelectedContainer(): void {
  const { selectedIds, setSelection } = useSelectionStore.getState();
  if (selectedIds.size !== 1) return;

  const id = [...selectedIds][0]!;
  const graph = requireGraph();
  const doc = getCurrentDoc();
  if (!doc) return;

  unwrapContainer(doc, graph, id, (ids) => setSelection(ids));
}
