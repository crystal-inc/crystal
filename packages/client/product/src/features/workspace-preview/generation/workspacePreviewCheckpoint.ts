import type { WorkspaceDocumentSnapshot } from '@repo/workspace';
import {
  getWorkspaceDocumentImageReader,
  getWorkspaceDocumentRef,
} from '@/features/workspace-runtime/workspaceDocumentReferences';
import type { WorkspacePreviewCheckpoint } from './types';

/** Capture scene identity together, retaining only the exact native resource reader. */
export function workspacePreviewCheckpoint(workspace: {
  captureSnapshot(): WorkspaceDocumentSnapshot;
  getPages(): readonly { id: string }[];
}): WorkspacePreviewCheckpoint {
  const imageReader =
    getWorkspaceDocumentRef(workspace)?.origin.kind === 'local'
      ? getWorkspaceDocumentImageReader(workspace)
      : undefined;
  return {
    snapshot: workspace.captureSnapshot(),
    firstPageId: workspace.getPages()[0]?.id ?? null,
    ...(imageReader ? { imageReader } : {}),
  };
}
