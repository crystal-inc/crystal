import type { ReactNode } from 'react';
import { createWorkspaceCanvasViewState } from '../workspace/workspaceCanvasViewState';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import type {
  EditorViewDescriptor,
  CanvasResourceDescriptor,
} from '../editor-space/editorSpace';

export interface WorkspaceCanvasRequest {
  readonly workspaceId: string;
  readonly pageId?: string;
  readonly descriptor: EditorViewDescriptor<CanvasResourceDescriptor>;
  readonly signal: AbortSignal;
  readonly viewState: ReturnType<typeof createWorkspaceCanvasViewState>;
}

/** Resource action owns its request lifetime; the rendering adapter acquires the document. */
export function useOpenWorkspaceCanvasBeside(
  render: (request: WorkspaceCanvasRequest) => ReactNode,
) {
  const editor = useEditorSpace();
  return (workspaceId: string, pageId?: string, title?: string) => {
    if (!editor) return;
    const controller = new AbortController();
    const request: WorkspaceCanvasRequest = {
      workspaceId,
      pageId,
      signal: controller.signal,
      viewState: createWorkspaceCanvasViewState(pageId),
      descriptor: {
        viewId: crypto.randomUUID(),
        paneId: 'side',
        resource: {
          kind: 'canvas',
          workspaceId,
          pageId,
          key: pageId ? `${workspaceId}:${pageId}` : workspaceId,
        },
      },
    };
    editor.open({
      adapter: {
        descriptor: request.descriptor,
        signal: request.signal,
        canvasSession: request.viewState.getSession,
        captureViewState: request.viewState.capture,
        commands: {},
        release() {},
      },
      title: title ?? workspaceId,
      render: render(request),
      close: () => controller.abort(),
    });
  };
}
