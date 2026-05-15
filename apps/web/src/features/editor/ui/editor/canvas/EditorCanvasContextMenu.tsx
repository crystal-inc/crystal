import { ContextMenu } from '@repo/ui-kit/overlays/ContextMenu';
import { wrapInContainer, unwrapContainer } from '@repo/engine/operations';
import { getParentingConfig } from '@repo/engine/nodes';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import type { ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

/**
 * Wraps the canvas area in a ContextMenu that opens on right-click.
 * Items are driven by the current selection:
 *   - Single section selected → "Unwrap"
 *   - Any other non-empty selection → "Wrap in section"
 *   - Empty selection → no menu shown (right-click still suppresses browser default)
 */
export function EditorCanvasContextMenu({ children }: Props) {
  const selectedIds = useSelectionStore((s) => s.selectedIds);
  const setSelection = useSelectionStore((s) => s.setSelection);
  // Subscribe to graph + structural version so node type lookups stay reactive.
  const graph = useSceneStore((s) => s.graph);
  const doc = useWorkspaceDoc();

  const ids = [...selectedIds];
  const hasSelection = ids.length > 0;

  const singleNode = graph && ids.length === 1 ? graph.getNode(ids[0]!) : null;
  const isSingleUnwrappableContainer =
    singleNode != null && getParentingConfig(singleNode).absorbsSiblingsOnPlace;

  function handleWrap() {
    if (!graph) return;
    doc.labeledTransact('Wrap in section', () => {
      const newId = wrapInContainer(graph, ids, 'section');
      if (newId) setSelection([newId]);
    });
  }

  function handleUnwrap() {
    if (!graph) return;
    const id = ids[0]!;
    const parentId = graph.getNode(id)?.parentId ?? null;
    const siblingIdsBefore = new Set(graph.getChildIds(parentId));
    doc.labeledTransact('Unwrap section', () => {
      const didUnwrap = unwrapContainer(graph, id);
      if (!didUnwrap) return;
      const promoted = graph.getChildIds(parentId).filter((cid) => !siblingIdsBefore.has(cid));
      if (promoted.length > 0) setSelection(promoted);
    });
  }

  return (
    <ContextMenu>
      <ContextMenu.Trigger className="absolute inset-0">
        {children}
      </ContextMenu.Trigger>
      {hasSelection && (
        <ContextMenu.Content>
          {isSingleUnwrappableContainer ? (
            <ContextMenu.Item onSelect={handleUnwrap}>Unwrap</ContextMenu.Item>
          ) : (
            <ContextMenu.Item onSelect={handleWrap}>Wrap in section</ContextMenu.Item>
          )}
        </ContextMenu.Content>
      )}
    </ContextMenu>
  );
}
