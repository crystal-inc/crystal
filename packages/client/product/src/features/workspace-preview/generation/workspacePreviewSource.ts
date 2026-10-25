import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';
import type { WorkspaceDocumentService } from '@/features/workspace-runtime/types';
import type { WorkspacePreviewSource } from './types';
/** Every repair holds the service lease for its exact document origin. */
export function createWorkspacePreviewSource(
  documents: WorkspaceDocumentService,
): WorkspacePreviewSource {
  return {
    async open(ref, signal) {
      const opened = await documents.open(
        ref,
        signal ?? AbortSignal.timeout(30_000),
      );
      try {
        await opened.doc.flushPersistence();
        await awaitWorkspaceActionsIdle(opened.doc);
        await opened.doc.flushPersistence();
        return opened;
      } catch (error) {
        await opened.close();
        throw error;
      }
    },
  };
}
