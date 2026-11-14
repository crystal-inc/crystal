import {
  AGENT_MAX_SELECTED_IDS,
  type AgentEditorContext,
  type AgentSpaceContext,
} from '@repo/api-contracts';
import { screenToWorld } from '@repo/engine/geometry';
import { getCanvasViewPresentation } from '@/features/editor/core/engine/canvasViewPresentation';
import { useCallback } from 'react';
import { useCodeModeAvailable } from '@/features/editor/core/code-mode/CodeModeContext';
import { usePages, useSelectedIds } from '@/features/editor/core/hooks';
import { canvasPageResource } from '@/features/editor/core/editor-space/editorSpace';
import { panelSpacePanePositions } from '@/features/editor/core/editor-space/panelSpacePanes';
import type { CanvasViewStatePorts } from '@/features/editor/core/engine/canvasStateBinding';
import { sceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';
import { getCanvasVisibleRect } from '@/features/editor/core/stores/canvasViewportSize';
import {
  useEditorSpace,
  type EditorPane,
} from '@/features/editor/core/workspace/EditorSpaceContext';

type SpacePane = AgentSpaceContext['panes'][number];

function canvasViewport(state: CanvasViewStatePorts) {
  const rect = getCanvasVisibleRect(state.viewportSize);
  if (rect.width <= 0 || rect.height <= 0) return;
  const camera = state.viewport.getState();
  return {
    ...screenToWorld(rect.x, rect.y, camera),
    width: rect.width / camera.scale,
    height: rect.height / camera.scale,
  };
}

function visibleView(pane: EditorPane): SpacePane['view'] {
  const tab = pane.tabs.find(
    ({ adapter }) =>
      adapter.descriptor.viewId === pane.activeViewId &&
      !adapter.signal.aborted,
  );
  if (!tab) return { kind: 'empty' };
  const { adapter } = tab;
  const title = (adapter.getMetadata?.().title || tab.title || 'View').slice(
    0,
    512,
  );
  if (adapter.browser) {
    const { url } = adapter.browser.getSnapshot();
    return {
      kind: 'browser',
      viewId: adapter.descriptor.viewId,
      title,
      url: url && url.length <= 8192 ? url : null,
    };
  }

  const binding = adapter.canvasSession?.()?.binding;
  const resource = canvasPageResource(adapter.descriptor.resource);
  const documentId = binding?.document.id ?? resource?.workspaceId;
  const pageId =
    binding?.state.page.getState().activePageId ?? resource?.pageId;
  if (!documentId || !pageId) return { kind: 'empty' };
  const state = binding?.state;
  const viewport = state && canvasViewport(state);
  return {
    kind: 'canvas',
    documentId,
    pageId,
    title,
    selectedIds: state
      ? [
          ...sceneSelectionNodeIds(
            (
              getCanvasViewPresentation(state.selection)?.selection ??
              state.selection
            ).getState().selection,
          ),
        ].slice(0, AGENT_MAX_SELECTED_IDS)
      : [],
    ...(viewport ? { viewport } : {}),
  };
}

/** Capture the visible editor views at send time, independently of the chat session. */
export function useAgentEditorContext(): () => AgentEditorContext {
  const editor = useEditorSpace();
  const { activePageId } = usePages();
  const selectedIds = useSelectedIds();
  const codeModeAvailable = useCodeModeAvailable();
  return useCallback(() => {
    const mode = editor?.isCodePresentationActive() ? 'code' : 'design';
    if (!editor?.panelSpace || editor.anchor === null)
      return {
        pageId: activePageId ?? null,
        selectedIds: [...selectedIds].slice(0, AGENT_MAX_SELECTED_IDS),
        ...(codeModeAvailable ? { mode } : {}),
      };

    const panes = editor.panelSpace;
    const positions = panelSpacePanePositions(panes.length);
    const maximizedPaneId = editor.layoutOwner.getSnapshot().maximizedPaneId;
    return {
      pageId: null,
      selectedIds: [],
      ...(codeModeAvailable ? { mode } : {}),
      space: {
        id: editor.anchor,
        panes: panes.flatMap((pane, index) =>
          pane.hidden ||
          (maximizedPaneId !== null && pane.id !== maximizedPaneId)
            ? []
            : [
                {
                  id: pane.id,
                  position: positions[index]!,
                  view: visibleView(pane),
                },
              ],
        ),
      },
    };
  }, [activePageId, codeModeAvailable, editor, selectedIds]);
}
