import type { ReactNode } from 'react';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import type { EditorViewDescriptor } from '../editor-space/editorSpace';

export interface WorkspaceCanvasRequest {
  readonly workspaceId: string;
  readonly descriptor: EditorViewDescriptor;
  readonly signal: AbortSignal;
}

/** Resource action owns its request lifetime; the rendering adapter acquires the document. */
export function useOpenWorkspaceCanvasBeside(
  render: (request: WorkspaceCanvasRequest) => ReactNode,
) {
  const editor = useEditorSpace();
  return (workspaceId: string) => {
    if (!editor) return;
    const controller = new AbortController();
    const request: WorkspaceCanvasRequest = {
      workspaceId,
      signal: controller.signal,
      descriptor: {
        viewId: crypto.randomUUID(),
        paneId: 'side',
        resource: { kind: 'canvas', key: workspaceId },
      },
    };
    editor.open({
      adapter: {
        descriptor: request.descriptor,
        signal: request.signal,
        commands: {},
        release() {},
      },
      render: render(request),
      close: () => controller.abort(),
    });
  };
}
