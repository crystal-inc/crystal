import { createEditorSpacePersistence } from '@/features/editor/core/editor-space/editorSpacePersistence';
import { beforeEach, expect, it } from 'vitest';
import { createEditorSpaceStorage } from '@/features/editor/core/storage/editorSpaceStorage';

beforeEach(() => window.localStorage.clear());

it('keeps versioned editor organization after a new storage client and a cleared page session', () => {
  const state = {
    version: 1 as const,
    panes: [
      {
        id: 'side',
        hidden: true,
        activeViewId: 'detail',
        tabs: [
          {
            descriptor: {
              viewId: 'detail',
              paneId: 'side',
              resource: {
                kind: 'canvas',
                key: 'workspace:page',
                workspaceId: 'workspace',
                pageId: 'page',
              },
            },
            title: 'Detail',
            viewState: null,
          },
        ],
      },
    ],
    layout: { shares: { main: 0.6, side: 0.4 }, maximizedPaneId: null },
    mainViews: [],
  };
  createEditorSpaceStorage('reader-a').write(state);
  window.sessionStorage.clear();
  expect(createEditorSpaceStorage('reader-a').read()).toEqual(state);
  expect(createEditorSpaceStorage('reader-b').read()).toBeNull();
});

it('refuses unsupported versions without restoring stale owners', () => {
  const storage = createEditorSpaceStorage('reader');
  // Storage is an untrusted I/O boundary. Its public writer also validates input.
  storage.write({
    version: 99,
    panes: [],
    mainViews: [],
    layout: { shares: {}, maximizedPaneId: null },
  });
  expect(storage.read()).toBeNull();
});

it('flushes the latest UI partition before teardown and rejects later checkpoint writes', async () => {
  const storage = createEditorSpaceStorage('flush-reader');
  let share = 0.4;
  const owner = createEditorSpacePersistence(() =>
    storage.write({
      version: 1,
      panes: [],
      mainViews: [],
      layout: {
        shares: { main: 1 - share, side: share },
        maximizedPaneId: null,
      },
    }),
  );
  owner.request();
  share = 0.7;
  owner.request();
  owner.flush();
  expect(storage.read()?.layout.shares.side).toBe(0.7);
  owner.request();
  owner.dispose();
  share = 0.2;
  owner.request();
  await Promise.resolve();
  expect(storage.read()?.layout.shares.side).toBe(0.7);
});
