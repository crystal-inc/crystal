import type { WorkspaceDoc } from '@repo/workspace';
import {
  bindWorkspaceDocumentRef,
  getWorkspaceDocumentRef,
} from '@/features/workspace-runtime/workspaceDocumentReferences';

/** Real origin metadata normally installed by workspace document opening. */
export function bindLocalAgentTestDocument(
  doc: WorkspaceDoc,
  accountId = 'test-user',
  libraryId = 'library',
): WorkspaceDoc {
  if (!getWorkspaceDocumentRef(doc))
    bindWorkspaceDocumentRef(doc, {
      workspaceId: doc.id,
      origin: { kind: 'local', accountId, libraryId },
    });
  return doc;
}
