import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createLocalWorkspaceCatalog,
  type WorkspaceCatalog,
  type WorkspaceId,
} from '@repo/workspace';
import { removeStoredPagePreviews } from '@/features/workspace-catalog/compatibility/page-previews';

const opened = 'opened-file' as WorkspaceId;
const other = 'other-file' as WorkspaceId;

let catalog: WorkspaceCatalog;

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  catalog = await createLocalWorkspaceCatalog({
    dbName: 'stored-page-previews',
    generateId: () => crypto.randomUUID(),
  });
});
afterEach(async () => {
  await catalog.destroy();
  vi.unstubAllGlobals();
});

/** What an earlier release left behind for one page. */
async function storePicture(workspaceId: WorkspaceId, pageId: string) {
  const record = await catalog.pagePreviews.commit!({
    workspaceId,
    pageId,
    expected: null,
    fingerprint: `pf1:${pageId}`,
    incomplete: false,
    asset: {
      bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
      mimeType: 'image/jpeg',
    },
    at: 1,
  });
  return record!.reference;
}

it('deletes the bytes of every page of the file, and keeps every other file', async () => {
  const kept = await storePicture(other, 'page-1');
  const pictures = [
    await storePicture(opened, 'page-1'),
    await storePicture(opened, 'deleted-page'),
  ];
  for (const picture of pictures)
    expect(await catalog.pagePreviews.readAsset(picture)).not.toBeNull();

  await removeStoredPagePreviews(catalog.pagePreviews, opened);

  expect(await catalog.pagePreviews.list(opened)).toEqual([]);
  for (const picture of pictures)
    expect(await catalog.pagePreviews.readAsset(picture)).toBeNull();
  expect(await catalog.pagePreviews.list(other)).toHaveLength(1);
  expect(await catalog.pagePreviews.readAsset(kept)).not.toBeNull();
});

it('writes nothing for a file without pictures', async () => {
  const retain = vi.fn(async () => undefined);

  await removeStoredPagePreviews(
    {
      list: (workspaceId) => catalog.pagePreviews.list(workspaceId),
      readAsset: async () => null,
      retain,
      subscribe: () => () => undefined,
    },
    opened,
  );

  expect(retain).not.toHaveBeenCalled();
});

it('leaves a catalog that cannot write its pictures alone', async () => {
  const list = vi.fn(async () => []);

  await removeStoredPagePreviews(
    { list, readAsset: async () => null, subscribe: () => () => undefined },
    opened,
  );

  expect(list).not.toHaveBeenCalled();
});
