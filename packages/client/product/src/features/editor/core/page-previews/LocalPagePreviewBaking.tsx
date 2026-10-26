import { useLayoutEffect, useState } from 'react';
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
  const ref = binding?.ref ?? getWorkspaceDocumentRef(doc);
  const repository =
    catalog &&
    ref &&
    ref.origin.kind === 'local' &&
    catalogHoldsDocument(catalog.origin, ref)
      ? writableRepository(catalog.catalog.pagePreviews)
      : null;
  // Keyed by the document's identity: one baker per document, however often
  // the binding object is rebuilt.
  return repository && ref ? (
    <LocalPagePreviewBaker
      key={workspaceRefKey(ref)}
      doc={doc}
      docRef={ref}
      repository={repository}
    />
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
  // The identity this baker was mounted for; a different one remounts it.
  const [ref] = useState(docRef);
  // In the layout phase, as the file-card lifecycle is: the editor bootstrap
  // destroys the document in a passive cleanup, after this has let it go.
  useLayoutEffect(() => {
    const baker = localPagePreviewBaker({
      doc,
      ref,
      repository,
      createWorker: startPagePreviewWorker,
      resources: createPagePreviewMainResources(doc),
      createFallbackRenderer: createPagePreviewFallbackRenderer,
    });
    return () => void baker.stop();
  }, [doc, ref, repository]);
  return null;
}

function writableRepository(
  repository: PagePreviewReader & Partial<PagePreviewWriter>,
): (PagePreviewReader & PagePreviewWriter) | null {
  return repository.commit && repository.retain && repository.remove
    ? (repository as PagePreviewReader & PagePreviewWriter)
    : null;
}
