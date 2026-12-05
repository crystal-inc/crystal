import { findScenePage } from '../../../core/engine/scenePage';
import type { SceneGraphLike } from '@repo/engine/scene';
import { getClientHost } from '@/platform';
import { getWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
import { createBrowserPreviewContent } from '@/features/editor/core/browser/browserContent';
import { FIRST_PANEL_SPACE_PANE } from '@/features/editor/core/editor-space/panelSpacePanes';
import { openNodesInBrowser } from '@/features/editor/core/operations/openNodesInBrowser';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { useOptionalWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { workspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';
import { BrowserView } from './BrowserView';

export function useOpenBrowserPreviewSpace() {
  const editor = useEditorSpace();
  const workspace = useOptionalWorkspaceDoc();
  return (
    nodeIds: readonly string[],
    graph: SceneGraphLike | null,
    canvas: CanvasSession | null,
  ) => {
    const source = canvas?.document ?? workspace;
    if (!editor || !source || (canvas && !canvas.binding.isCurrent())) return;
    const page =
      canvas?.binding.getPage() ??
      findScenePage(source, graph);
    const key =
      page &&
      JSON.stringify([
        'preview',
        workspaceViewIdentity(source.id, getWorkspaceDocumentRef(source)).key,
        page.id,
        [...new Set(nodeIds)].sort(),
      ]);
    const anchor = editor.getAnchor();
    void openNodesInBrowser(
      {
        nodeIds,
        openPreview: (document) => {
          if (editor.getAnchor() !== anchor) return true;
          const existing =
            key &&
            editor.focusBrowserSpace(
              (adapter) =>
                adapter.descriptor.resource.key === key &&
                adapter.browser?.getSnapshot().previewTitle !== undefined &&
                adapter.browser.getSnapshot().url === null,
            );
          if (existing) {
            existing.adapter.browser?.refreshPreview?.(document);
            return true;
          }
          const content = createBrowserPreviewContent(
            getClientHost().browser,
            (request) => <BrowserView request={request} />,
            document,
            {
              workspaceId: source.id,
              paneId: editor.tabsOwned ? FIRST_PANEL_SPACE_PANE : 'side',
              key,
            },
          );
          if (!content) return false;
          if (!editor.tabsOwned) {
            editor.open(content);
            return true;
          }
          if (editor.openBrowserSpace(content)) return true;
          content.close();
          return false;
        },
      },
      canvas ?? undefined,
    );
  };
}
