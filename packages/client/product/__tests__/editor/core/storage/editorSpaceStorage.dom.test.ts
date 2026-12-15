import { createEditorSpacePersistence } from '@/features/editor/core/editor-space/editorSpacePersistence';
import { beforeEach, expect, it } from 'vitest';
import { createEditorSpaceStorage } from '@/features/editor/core/storage/editorSpaceStorage';

beforeEach(() => window.localStorage.clear());

const view = (key: string, x: number) => ({
  key,
  viewState: {
    workspaceId: key,
    pageId: 'page',
    camera: { x, y: 0, scale: 1 },
    selection: { targets: [] },
  },
});

it("keeps Main's saved views after a new storage client and a cleared page session", () => {
  const state = { mainViews: [view('workspace', 10), view('other', 20)] };
  createEditorSpaceStorage('reader-a').write(state);
  window.sessionStorage.clear();
  expect(createEditorSpaceStorage('reader-a').read()).toEqual(state);
  expect(createEditorSpaceStorage('reader-b').read()).toBeNull();
});

it('refuses unsupported versions without restoring stale owners', () => {
  window.localStorage.setItem(
    'editor:editorSpace:reader',
    JSON.stringify({ version: 99, mainViews: [view('workspace', 0)] }),
  );
  expect(createEditorSpaceStorage('reader').read()).toBeNull();
});

it('flushes the latest views before teardown and rejects later checkpoint writes', async () => {
  const storage = createEditorSpaceStorage('flush-reader');
  let x = 4;
  const owner = createEditorSpacePersistence(() =>
    storage.write({ mainViews: [view('workspace', x)] }),
  );
  owner.request();
  x = 7;
  owner.request();
  owner.flush();
  expect(storage.read()?.mainViews).toEqual([view('workspace', 7)]);
  owner.request();
  owner.dispose();
  x = 2;
  owner.request();
  await Promise.resolve();
  expect(storage.read()?.mainViews).toEqual([view('workspace', 7)]);
});
