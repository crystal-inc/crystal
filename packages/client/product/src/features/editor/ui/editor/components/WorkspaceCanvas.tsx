import { useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import {
  useOpenWorkspaceCanvasBeside,
  type WorkspaceCanvasRequest,
} from '@/features/editor/core/hooks/useOpenWorkspaceCanvasBeside';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { WorkspaceCanvasDocument } from '@/features/editor/core/workspace/WorkspaceCanvasDocument';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { PageCanvas } from './PageCanvas';

export function useOpenWorkspaceBeside() {
  return useOpenWorkspaceCanvasBeside((request) => (
    <WorkspaceCanvas key={request.descriptor.viewId} request={request} />
  ));
}

function WorkspaceCanvas({ request }: { request: WorkspaceCanvasRequest }) {
  const main = useCanvasSession();
  // Same workspace borrows the registered canonical owner, including history,
  // sync and persistence. Opening another Page never starts another connection.
  return main.document.id === request.workspaceId ? (
    <ReadyWorkspaceCanvas request={request} />
  ) : (
    <WorkspaceCanvasDocument workspaceId={request.workspaceId}>
      <ReadyWorkspaceCanvas request={request} />
    </WorkspaceCanvasDocument>
  );
}

function ReadyWorkspaceCanvas({
  request,
}: {
  request: WorkspaceCanvasRequest;
}) {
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
    return () => {
      request.signal.removeEventListener('abort', close);
    };
  });
  if (!owned) return <p role='alert'>This workspace has no available Page.</p>;
  return <PageCanvas owned={owned} />;
}
