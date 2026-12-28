import {
  workspaceRefKey,
  type WorkspaceDoc,
  type WorkspaceId,
} from '@repo/workspace';
import { useOptionalWorkspaceDocumentBinding } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { getWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
import {
  catalogHoldsDocument,
  useWorkspaceCatalog,
} from '../context/WorkspaceCatalogContext';
import { useRemoveStoredPagePreviews } from './useRemoveStoredPagePreviews';

/** Removes the page pictures stored for the open document, for a LOCAL one only. */
export function StoredPagePreviewRemoval({ doc }: { doc: WorkspaceDoc }) {
  const { origin } = useWorkspaceCatalog();
  const binding = useOptionalWorkspaceDocumentBinding();
  const ref = binding?.ref ?? getWorkspaceDocumentRef(doc);
  if (ref?.origin.kind !== 'local' || !catalogHoldsDocument(origin, ref))
    return null;
  return (
    <RemoveStoredPagePreviews
      key={workspaceRefKey(ref)}
      workspaceId={ref.workspaceId as WorkspaceId}
    />
  );
}

function RemoveStoredPagePreviews({
  workspaceId,
}: {
  workspaceId: WorkspaceId;
}) {
  const { catalog } = useWorkspaceCatalog();
  useRemoveStoredPagePreviews(catalog.pagePreviews, workspaceId);
  return null;
}
