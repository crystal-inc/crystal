import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createLocalWorkspaceCatalog,
  type PagePreviewReader,
  type PagePreviewWriter,
  type WorkspaceCatalog,
  type WorkspaceId,
} from '../../src';
import {
  definePagePreviewReaderContract,
  definePagePreviewWriterContract,
} from './_PagePreviewRepository.contract';

function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
afterEach(() => vi.unstubAllGlobals());

async function openLocal(scope: string): Promise<{
  repository: PagePreviewReader & PagePreviewWriter;
  close(): Promise<void>;
}> {
  const dbName = `designer-page-preview:test:${scope}`;
  const catalog = await createLocalWorkspaceCatalog({
    dbName,
    generateId: vi.fn<() => string>(() => crypto.randomUUID()),
  });
  const { commit, retain } = catalog.pagePreviews;
  if (!commit || !retain)
    throw new Error('A local catalog writes page previews');
  return {
    repository: catalog.pagePreviews as PagePreviewReader & PagePreviewWriter,
    close: async () => {
      await catalog.destroy();
      await deleteDatabase(dbName);
    },
  };
}

definePagePreviewReaderContract(async (scope) => {
  const { repository, close } = await openLocal(scope);
  return {
    reader: repository,
    seed: async (input) => {
      const current = (await repository.list(input.workspaceId)).find(
        (record) => record.pageId === input.pageId,
      );
      const record = await repository.commit({
        ...input,
        expected: current?.fingerprint ?? null,
      });
      if (!record) throw new Error('Seed commit was refused');
      return record;
    },
    close,
  };
});

definePagePreviewWriterContract(async (scope) => {
  const { repository, close } = await openLocal(scope);
  return { repository, close };
});

describe('LocalPagePreviewRepository', () => {
  it('persists a page preview through a cold reopen without cross-channel notifications', async () => {
    const dbName = 'designer-page-preview:test:reopen-isolated';
    const id = 'reopen-workspace' as WorkspaceId;
    let catalog = await createLocalWorkspaceCatalog({ dbName });

    async function expectIsolatedPageUpdate<T>(
      current: WorkspaceCatalog,
      update: () => Promise<T>,
    ): Promise<T> {
      const catalogChanges = vi.fn();
      const fileChanges = vi.fn();
      const stopCatalog = current.subscribe(catalogChanges);
      const stopFiles = current.previews.subscribe(fileChanges);
      try {
        const result = await update();
        expect(catalogChanges).not.toHaveBeenCalled();
        expect(fileChanges).not.toHaveBeenCalled();
        return result;
      } finally {
        stopCatalog();
        stopFiles();
      }
    }

    try {
      const pageChanges = vi.fn();
      const stopPages = catalog.pagePreviews.subscribe(pageChanges);
      try {
        await catalog.previews.markStale({
          workspaceId: 'file-only' as WorkspaceId,
          sourceRevision: 'r1',
          firstPageId: null,
          rendererVersion: 'v',
          preset: 'workspace-card-v1',
          width: 10,
          height: 10,
          at: 0,
        });
        expect(pageChanges).not.toHaveBeenCalled();
      } finally {
        stopPages();
      }

      const stored = await expectIsolatedPageUpdate(catalog, () =>
        catalog.pagePreviews.commit!({
          workspaceId: id,
          pageId: 'page-1',
          expected: null,
          fingerprint: 'fp-1',
          incomplete: false,
          asset: { bytes: new Uint8Array([1]), mimeType: 'image/jpeg' },
          at: 1,
        }),
      );
      expect(stored).not.toBeNull();

      await catalog.destroy();
      catalog = await createLocalWorkspaceCatalog({ dbName });
      expect(await catalog.pagePreviews.list(id)).toEqual([stored]);

      await expectIsolatedPageUpdate(catalog, () =>
        catalog.pagePreviews.retain!(id, []),
      );
      expect(await catalog.pagePreviews.list(id)).toEqual([]);
    } finally {
      await catalog.destroy();
      await deleteDatabase(dbName);
    }
  });
});
