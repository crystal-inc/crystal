import { unwrapContainer as engineUnwrapContainer } from '@repo/engine/operations';
import { getParentingConfig } from '@repo/engine/nodes';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';

/**
 * Generic ungroup: unwraps every passed-in container (frame or section) and
 * sets selection to the promoted children. One `labeledTransact` wraps all
 * unwraps so multi-selection is a single undo step.
 *
 * Non-unwrappable nodes are skipped silently — callers decide gating
 * upstream (e.g. the canvas context menu hides the action when any
 * non-unwrappable node is in the selection).
 */
export function ungroup(
  doc: WorkspaceDoc,
  graph: SceneGraphLike,
  ids: readonly string[],
  setSelection: (ids: string[]) => void,
): void {
  if (ids.length === 0) return;

  doc.labeledTransact('Ungroup', () => {
    const promoted: string[] = [];
    for (const id of ids) {
      const node = graph.getNode(id);
      if (!node || !getParentingConfig(node).unwrappable) continue;
      const result = engineUnwrapContainer(graph, id);
      if (result) promoted.push(...result);
    }
    if (promoted.length > 0) setSelection(promoted);
  });
}

/**
 * Imperative wrapper: pulls selection + graph + doc from the relevant
 * singletons and calls `ungroup`. Safe to invoke from module-level
 * shortcut handlers.
 */
export function ungroupSelection(): void {
  const { selectedIds, setSelection } = useSelectionStore.getState();
  if (selectedIds.size === 0) return;

  const graph = requireGraph();
  const doc = getCurrentDoc();
  if (!doc) return;

  ungroup(doc, graph, [...selectedIds], setSelection);
}
