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
  catalog: WorkspaceCatalog;
  repository: PagePreviewReader & PagePreviewWriter;
  close(): Promise<void>;
}> {
  const dbName = `designer-page-preview:test:${scope}`;
  const catalog = await createLocalWorkspaceCatalog({
    dbName,
    generateId: vi.fn<() => string>(() => crypto.randomUUID()),
  });
  const { commit, retain } = catalog.pagePreviews;
  if (!commit || !retain) throw new Error('A local catalog writes page previews');
  return {
    catalog,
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
  it('keeps page records across a catalog reopen', async () => {
    const dbName = 'designer-page-preview:test:reopen';
    const id = 'reopen-workspace' as WorkspaceId;
    const first = await createLocalWorkspaceCatalog({ dbName });
    const stored = await first.pagePreviews.commit!({
      workspaceId: id,
      pageId: 'page-1',
      expected: null,
      fingerprint: 'fp-1',
      incomplete: false,
      asset: { bytes: new Uint8Array([1]), mimeType: 'image/jpeg' },
      at: 1,
    });
    await first.destroy();
    const second = await createLocalWorkspaceCatalog({ dbName });
    try {
      expect(await second.pagePreviews.list(id)).toEqual([stored]);
    } finally {
      await second.destroy();
      await deleteDatabase(dbName);
    }
  });

  it('does not report a file-preview change to page-preview subscribers', async () => {
    const { catalog, repository, close } = await openLocal('isolation');
    try {
      const seen: WorkspaceId[] = [];
      const stop = repository.subscribe((changed) => seen.push(changed));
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
      stop();
      expect(seen).toEqual([]);
    } finally {
      await close();
    }
  });

  it('a page-preview commit wakes neither catalog nor file-preview listeners', async () => {
    const { catalog, repository, close } = await openLocal('quiet');
    try {
      const catalogChanges = vi.fn();
      const fileChanges = vi.fn();
      const stopCatalog = catalog.subscribe(catalogChanges);
      const stopFiles = catalog.previews.subscribe(fileChanges);
      await repository.commit({
        workspaceId: 'quiet-workspace' as WorkspaceId,
        pageId: 'page-1',
        expected: null,
        fingerprint: 'fp-1',
        incomplete: false,
        asset: { bytes: new Uint8Array([1]), mimeType: 'image/jpeg' },
        at: 1,
      });
      await repository.retain('quiet-workspace' as WorkspaceId, []);
      stopCatalog();
      stopFiles();
      expect(catalogChanges).not.toHaveBeenCalled();
      expect(fileChanges).not.toHaveBeenCalled();
    } finally {
      await close();
    }
  });
});
