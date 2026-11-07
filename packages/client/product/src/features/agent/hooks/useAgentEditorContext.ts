import {
  AGENT_MAX_SELECTED_IDS,
  type AgentEditorContext,
} from '@repo/api-contracts';
import { useCallback } from 'react';
import { usePages, useSelectedIds } from '@/features/editor/core/hooks';
import { sceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { panelSpaceCanvases } from '@/features/editor/core/workspace/panelSpaceCanvases';

/** Read the canvas scope at send time, independently of the task's session. */
export function useAgentEditorContext(
  documentId: string,
): () => AgentEditorContext {
  const editor = useEditorSpace();
  const { activePageId } = usePages();
  const selectedIds = useSelectedIds();
  return useCallback(() => {
    if (!editor?.panelSpace)
      return {
        pageId: activePageId ?? null,
        selectedIds: [...selectedIds].slice(0, AGENT_MAX_SELECTED_IDS),
      };

    const canvases = panelSpaceCanvases(
      editor.panelSpace,
      documentId,
      editor.getWorkspaceKey(),
    );
    const focused = editor.space.getFocusedViewId();
    const canvas =
      canvases.find(({ adapter }) => adapter.descriptor.viewId === focused) ??
      canvases[0];
    const binding = canvas?.adapter.canvasSession?.()?.binding;
    return {
      pageId:
        binding?.state.page.getState().activePageId ??
        canvas?.resource.pageId ??
        null,
      selectedIds: binding
        ? [
            ...sceneSelectionNodeIds(
              binding.state.selection.getState().selection,
            ),
          ].slice(0, AGENT_MAX_SELECTED_IDS)
        : [],
    };
  }, [activePageId, documentId, editor, selectedIds]);
}
