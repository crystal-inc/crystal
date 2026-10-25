import { useLayoutEffect, useMemo } from 'react';
import {
  workspaceRefKey,
  type PagePreviewReader,
  type PagePreviewWriter,
  type WorkspaceDoc,
  type WorkspaceRef,
} from '@repo/workspace';
import {
  catalogHoldsDocument,
  useOptionalWorkspaceCatalog,
} from '@/features/workspace-catalog';
import { getWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
import { useOptionalWorkspaceDocumentBinding } from '../workspace/WorkspaceDocContext';
import { localPagePreviewBaker } from './localPagePreviewBaker';
import { createPagePreviewFallbackRenderer } from './pagePreviewFallbackRenderer';
import { createPagePreviewMainResources } from './pagePreviewMainResources';
import { startPagePreviewWorker } from './startPagePreviewWorker';

/**
 * Keeps the open document's page previews current while it is mounted — for a
 * LOCAL document only, whose catalog stores the pictures this device renders.
 * A hosted document's previews are rendered by the server.
 */
export function LocalPagePreviewBaking({ doc }: { doc: WorkspaceDoc }) {
  const catalog = useOptionalWorkspaceCatalog();
  const binding = useOptionalWorkspaceDocumentBinding();
  const current = binding?.ref ?? getWorkspaceDocumentRef(doc);
  const key = current ? workspaceRefKey(current) : null;
  // One baker per document identity, however often the binding is rebuilt.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ref = useMemo(() => current, [key]);
  const repository =
    catalog &&
    ref &&
    ref.origin.kind === 'local' &&
    catalogHoldsDocument(catalog.origin, ref)
      ? writableRepository(catalog.catalog.pagePreviews)
      : null;
  return repository && ref ? (
    <LocalPagePreviewBaker doc={doc} docRef={ref} repository={repository} />
  ) : null;
}

function LocalPagePreviewBaker({
  doc,
  docRef,
  repository,
}: {
  doc: WorkspaceDoc;
  docRef: WorkspaceRef;
  repository: PagePreviewReader & PagePreviewWriter;
}) {
  // In the layout phase, as the file-card lifecycle is: the editor bootstrap
  // destroys the document in a passive cleanup, after this has let it go.
  useLayoutEffect(() => {
    const baker = localPagePreviewBaker({
      doc,
      ref: docRef,
      repository,
      createWorker: startPagePreviewWorker,
      resources: createPagePreviewMainResources(doc),
      createFallbackRenderer: createPagePreviewFallbackRenderer,
    });
    return () => void baker.stop();
  }, [doc, docRef, repository]);
  return null;
}

function writableRepository(
  repository: PagePreviewReader & Partial<PagePreviewWriter>,
): (PagePreviewReader & PagePreviewWriter) | null {
  return repository.commit && repository.retain
    ? (repository as PagePreviewReader & PagePreviewWriter)
    : null;
}
