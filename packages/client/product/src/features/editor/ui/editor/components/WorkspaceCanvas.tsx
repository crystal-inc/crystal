import {
  useOpenWorkspaceCanvasBeside,
  type WorkspaceCanvasRequest,
} from '@/features/editor/core/hooks/useOpenWorkspaceCanvasBeside';
import { WorkspaceCanvasDocument } from '@/features/editor/core/workspace/WorkspaceCanvasDocument';
import { useWorkspaceCanvasSession } from '@/features/editor/core/hooks/useWorkspaceCanvasSession';
import { PageCanvas } from './PageCanvas';

export function useOpenWorkspaceBeside() {
  return useOpenWorkspaceCanvasBeside((request) => (
    <WorkspaceCanvas key={request.descriptor.viewId} request={request} />
  ));
}

function WorkspaceCanvas({ request }: { request: WorkspaceCanvasRequest }) {
  return (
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
  const owned = useWorkspaceCanvasSession(request);
  if (!owned) return <p role='alert'>This workspace has no available Page.</p>;
  return <PageCanvas owned={owned} />;
}
