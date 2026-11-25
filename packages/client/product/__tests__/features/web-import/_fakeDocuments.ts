import { WorkspaceDoc, type WorkspaceRef } from '@repo/workspace';
import type { WorkspaceDocumentService } from '@/features/workspace-runtime/types';

/** Opens a file from its own pool, the way the app's document service does. */
export const fakeDocuments = {
  reference: (workspaceId: string): WorkspaceRef => ({
    workspaceId,
    origin: { kind: 'local', accountId: 'reader', libraryId: 'library' },
  }),
  open: async (ref: { workspaceId: string }) => {
    const doc = await WorkspaceDoc.open({ workspaceId: ref.workspaceId });
    return { doc, close: () => doc.destroy() };
  },
} as unknown as WorkspaceDocumentService;
