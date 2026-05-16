import { ContextMenu } from '@repo/ui-kit/overlays/ContextMenu';
import { wrapInContainer } from '@repo/engine/operations';
import { getParentingConfig } from '@repo/engine/nodes';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { unwrapSection } from '@/features/editor/core/utils/unwrapSelection';
import type { ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

/**
 * Wraps the canvas area in a ContextMenu that opens on right-click.
 * Items are driven by the current selection:
 *   - Single section selected → "Unwrap"
 *   - Any other non-empty selection → "Wrap in section"
 *   - Empty selection → right-click suppresses browser default but does not open the menu
 */
export function EditorCanvasContextMenu({ children }: Props) {
  const selectedIds = useSelectionStore((s) => s.selectedIds);
  const setSelection = useSelectionStore((s) => s.setSelection);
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
    unwrapSection(doc, graph, ids[0]!, setSelection);
  }

  return (
    <ContextMenu>
      {/* Capture-phase gate: when there is no selection, absorb the right-click
          event before it reaches the Trigger (which would open the menu and
          attach window listeners). e.preventDefault() suppresses the browser
          default; e.stopPropagation() prevents the Trigger from seeing the
          event. The Trigger is still rendered so it keeps its absolute-inset
          layout role. */}
      <div
        className="absolute inset-0"
        onContextMenuCapture={(e) => {
          if (!hasSelection) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
      >
        <ContextMenu.Trigger className="absolute inset-0">
          {children}
        </ContextMenu.Trigger>
      </div>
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
