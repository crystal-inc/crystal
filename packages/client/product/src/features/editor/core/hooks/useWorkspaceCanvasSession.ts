import { useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import { createPageCanvasSession } from '../workspace/createPageCanvasSession';
import type { WorkspaceCanvasRequest } from './useOpenWorkspaceCanvasBeside';

/** The resource request owns Page selection, its local session and terminal abort. */
export function useWorkspaceCanvasSession(request: WorkspaceCanvasRequest) {
  const document = useWorkspaceDoc();
  const editor = useEditorSpace();
  const [owned] = useState(() => {
    const page = document.getPages()[0];
    if (!page) return null;
    return createPageCanvasSession(
      document,
      page,
      request.descriptor,
      () =>
        !request.signal.aborted &&
        editor?.space.getFocusedViewId() === request.descriptor.viewId,
    );
  });
  useMountEffect(() => {
    const close = () => owned?.close();
    request.signal.addEventListener('abort', close, { once: true });
    if (request.signal.aborted) close();
    return () => request.signal.removeEventListener('abort', close);
  });
  return owned;
}
