import { it, fc } from '@fast-check/vitest';
import { beforeEach, afterEach, expect, vi } from 'vitest';
import { createEditorSpaceStorage } from '@/features/editor/core/storage/editorSpaceStorage';

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

const organization = fc
  .tuple(
    fc.uuid(),
    fc.uniqueArray(fc.uuid(), { minLength: 1, maxLength: 12 }),
    fc.double({ min: 0.01, max: 0.99, noNaN: true }),
  )
  .map(([workspaceId, ids, share]) => ({
    version: 1,
    panes: [
      {
        id: 'side',
        hidden: true,
        activeViewId: ids[ids.length - 1]!,
        tabs: ids.map((viewId) => ({
          descriptor: {
            viewId,
            paneId: 'side',
            resource: {
              kind: 'canvas',
              workspaceId,
              pageId: 'page',
              key: `${workspaceId}:page`,
            },
          },
          title: 'Reference',
          viewState: { pageId: 'page', snapshot: null },
        })),
      },
    ],
    layout: { shares: { main: 1 - share, side: share }, maximizedPaneId: null },
    mainViews: [],
  }));

it.prop([organization])(
  'roundtrips card order, active identity, hidden state and normalized partition through durable public storage',
  (value) => {
    const storage = createEditorSpaceStorage('reader');
    storage.write(value);
    expect(createEditorSpaceStorage('reader').read()).toEqual(value);
  },
);

it.prop([organization])(
  'rejects duplicate card identities instead of registering two owners',
  (value) => {
    const pane = value.panes[0]!;
    const storage = createEditorSpaceStorage('duplicate-reader');
    storage.write({
      ...value,
      panes: [{ ...pane, tabs: [...pane.tabs, pane.tabs[0]!] }],
    });
    expect(storage.read()).toBeNull();
  },
);

it.prop([fc.double({ min: 1.001, max: 1000, noNaN: true })])(
  'rejects out-of-range saved shares before they can produce a negative canvas extent',
  (side) => {
    const storage = createEditorSpaceStorage('invalid-layout-reader');
    storage.write({
      version: 1,
      panes: [],
      mainViews: [],
      layout: { shares: { main: 0.5, side }, maximizedPaneId: null },
    });
    expect(storage.read()).toBeNull();
  },
);

it.prop([organization, fc.uuid()])(
  'refuses live hosted session authority in persisted canvas references',
  (value, sessionId) => {
    const pane = value.panes[0]!;
    const tab = pane.tabs[0]!;
    const storage = createEditorSpaceStorage('session-proof');
    storage.write({
      ...value,
      panes: [
        {
          ...pane,
          activeViewId: tab.descriptor.viewId,
          tabs: [
            {
              ...tab,
              descriptor: {
                ...tab.descriptor,
                resource: {
                  ...tab.descriptor.resource,
                  reference: {
                    workspaceId: tab.descriptor.resource.workspaceId,
                    origin: {
                      kind: 'hosted',
                      accountId: 'account',
                      endpoint: 'https://api.example.test/',
                      sessionId,
                    },
                  },
                },
              },
            },
          ],
        },
      ],
    });
    expect(storage.read()).toBeNull();
  },
);
