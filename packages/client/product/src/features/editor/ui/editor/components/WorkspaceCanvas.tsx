import type { WorkspacePage } from '@repo/workspace';
import type { CanvasViewSnapshot } from '@/features/editor/core/workspace/canvasViewSnapshot';
import type { RefObject } from 'react';
import { useWorkspaceCanvasResource } from '@/features/editor/core/hooks/useWorkspaceCanvasResource';
import { EditorContentPresentation } from '@/features/editor/core/workspace/EditorSpaceContext';
import { type WorkspaceCanvasRequest } from '@/features/editor/core/workspace/workspaceCanvasContent';
import { WorkspaceCanvasDocument } from '@/features/editor/core/workspace/WorkspaceCanvasDocument';
import { useWorkspaceCanvasSession } from '@/features/editor/core/hooks/useWorkspaceCanvasSession';
import { EditorCanvasPlaceholder } from '@/features/editor/ui/status/EditorCanvasPlaceholder';
import { isPanelSpacePane } from '@/features/editor/core/editor-space/panelSpacePanes';
import { PageCanvas } from './PageCanvas';

export function WorkspaceCanvas({
  request,
}: {
  request: WorkspaceCanvasRequest;
}) {
  return (
    <WorkspaceCanvasDocument
      workspaceId={request.workspaceId}
      reference={request.reference}
      loading={
        isPanelSpacePane(request.descriptor.paneId) ? (
          <EditorCanvasPlaceholder />
        ) : undefined
      }
    >
      <ReadyWorkspaceCanvas request={request} />
    </WorkspaceCanvasDocument>
  );
}

function ReadyWorkspaceCanvas({
  request,
}: {
  request: WorkspaceCanvasRequest;
}) {
  const {
    page: available,
    saved,
    generation,
  } = useWorkspaceCanvasResource(request);
  if (!available)
    return (
      <EditorContentPresentation>
        <p role='alert'>This workspace has no available Page.</p>
      </EditorContentPresentation>
    );
  return (
    <ReadyPageCanvas
      key={generation}
      request={request}
      page={available}
      saved={saved}
    />
  );
}
function ReadyPageCanvas({
  request,
  page,
  saved,
}: {
  request: WorkspaceCanvasRequest;
  page: WorkspacePage;
  saved: RefObject<CanvasViewSnapshot | null>;
}) {
  const owned = useWorkspaceCanvasSession(request, page, saved);
  return <PageCanvas owned={owned} />;
}
