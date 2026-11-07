import { useState, type RefObject } from 'react';
import type { WorkspacePage } from '@repo/workspace';
import type { CanvasViewSnapshot } from '../workspace/canvasViewSnapshot';
import { useMountEffect } from '@repo/shared/react';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import { createPageCanvasSession } from '../workspace/createPageCanvasSession';
import type { WorkspaceCanvasRequest } from '../workspace/workspaceCanvasContent';

/** The resource request owns Page selection, its local session and terminal abort. */
export function useWorkspaceCanvasSession(
  request: WorkspaceCanvasRequest,
  page: WorkspacePage,
  saved: RefObject<CanvasViewSnapshot | null>,
) {
  const document = useWorkspaceDoc();
  const editor = useEditorSpace();
  const [owned] = useState(() => {
    return createPageCanvasSession(
      document,
      page,
      request.descriptor,
      () =>
        !request.signal.aborted &&
        editor?.space.getFocusedViewId() === request.descriptor.viewId,
      // Replacement can render before the retiring session's passive cleanup saves its UI.
      request.viewState.capture().snapshot ?? saved.current ?? undefined,
      request.signal,
    );
  });
  useMountEffect(() => {
    const releaseState = request.viewState.own(owned.session);
    const close = () => owned.close();
    request.signal.addEventListener('abort', close, { once: true });
    if (request.signal.aborted) close();
    return () => {
      request.signal.removeEventListener('abort', close);
      releaseState();
      // StrictMode may replay this mount. Terminal close belongs to the request,
      // and obsolete Page bindings are invalidated by their resource identity.
    };
  });
  return owned;
}
