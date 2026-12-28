import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type {
  PagePreviewRecord,
  WorkspaceCatalog,
  WorkspaceDoc,
  WorkspaceId,
  WorkspaceRef,
} from '@repo/workspace';
import {
  StoredPagePreviewRemoval,
  WorkspaceCatalogContext,
  type WorkspaceCatalogContextValue,
} from '@/features/workspace-catalog';
import { bindWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';

const opened = 'opened-file' as WorkspaceId;
const library: WorkspaceRef['origin'] = {
  kind: 'local',
  libraryId: 'library-1',
  accountId: 'account-1',
};

afterEach(cleanup);

function openFile(origin: WorkspaceRef['origin']) {
  const list = vi.fn(async () => [{ pageId: 'page-1' } as PagePreviewRecord]);
  const retain = vi.fn(async () => undefined);
  const doc = {} as WorkspaceDoc;
  bindWorkspaceDocumentRef(doc, { workspaceId: opened, origin });
  render(
    <WorkspaceCatalogContext
      value={{
        status: 'ready',
        value: {
          catalog: {
            pagePreviews: { list, retain },
          } as unknown as WorkspaceCatalog,
          origin: library,
        } as WorkspaceCatalogContextValue,
      }}
    >
      <StoredPagePreviewRemoval doc={doc} />
    </WorkspaceCatalogContext>,
  );
  return { list, retain };
}

it('removes the pictures of a local file as it opens', async () => {
  const { retain } = openFile(library);

  await vi.waitFor(() => expect(retain).toHaveBeenCalledWith(opened, []));
});

it('leaves a file this catalog does not hold alone', () => {
  const elsewhere = openFile({ ...library, libraryId: 'library-2' });
  const hosted = openFile({
    kind: 'hosted',
    endpoint: 'https://example.test',
    accountId: 'account-1',
    sessionId: 'session-1',
  });

  expect(elsewhere.list).not.toHaveBeenCalled();
  expect(hosted.list).not.toHaveBeenCalled();
});
