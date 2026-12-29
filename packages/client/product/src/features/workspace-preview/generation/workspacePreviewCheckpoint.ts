import {
  WorkspaceDoc,
  type WorkspaceRef,
  type WorkspaceDocumentSnapshot,
} from '@repo/workspace';
import {
  getWorkspaceDocumentImageReader,
  getWorkspaceDocumentRef,
} from '@/features/workspace-runtime/workspaceDocumentReferences';
import type { WorkspacePreviewCheckpoint } from './types';

/** Capture scene identity together, retaining only the exact native resource reader. */
export function workspacePreviewCheckpoint(workspace: {
  captureSnapshot(): WorkspaceDocumentSnapshot;
  getUserPages(): readonly { id: string }[];
}): WorkspacePreviewCheckpoint & { snapshot: WorkspaceDocumentSnapshot } {
  const imageReader =
    getWorkspaceDocumentRef(workspace)?.origin.kind === 'local'
      ? getWorkspaceDocumentImageReader(workspace)
      : undefined;
  return {
    snapshot: workspace.captureSnapshot(),
    firstPageId: workspace.getUserPages()[0]?.id ?? null,
    ...(imageReader ? { imageReader } : {}),
  };
}

/** A local file can be borrowed again by its exact origin, even across a
 * final flush. Never send live state to callers requesting detached bytes. */
export function workspaceCardTarget(
  workspace: Parameters<typeof workspacePreviewCheckpoint>[0],
  ref: WorkspaceRef | undefined = getWorkspaceDocumentRef(workspace),
): WorkspacePreviewCheckpoint {
  if (
    ref?.origin.kind !== 'local' ||
    !(workspace instanceof WorkspaceDoc) ||
    workspace.backend !== 'yjs' ||
    workspace.id !== ref.workspaceId
  )
    return workspacePreviewCheckpoint(workspace);
  return {
    snapshot: {
      workspaceId: workspace.id,
      revision: workspace.getRevision(),
      localRef: ref,
    },
    firstPageId: workspace.getUserPages()[0]?.id ?? null,
  };
}
