import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeStoredEditorTabs } from '@/features/editor/compatibility/editor-tabs/index';
import { createEditorTabsStorage } from '@/features/editor/core/storage/editorTabsStorage';
import {
  BROWSER_ONLY_V1,
  HOSTED_REFERENCE,
  releasedEditorTabsReader,
  TABS_WITH_SPACES_V1,
} from './_fixtures';

const KEY = 'editor:editorTabs:reader';
let values: Map<string, string>;
beforeEach(() => {
  values = new Map();
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

const PAGE_TAB = {
  id: 'tab-page',
  title: 'Home',
  workspaceName: 'Marketing site',
  resource: { kind: 'canvas', workspaceId: 'ws-local', pageId: 'page-1' },
} as const;
const HOSTED_TAB = {
  id: 'tab-hosted',
  title: 'Pricing',
  workspaceName: 'Hosted file',
  resource: {
    kind: 'canvas',
    workspaceId: 'ws-hosted',
    pageId: 'page-3',
    reference: HOSTED_REFERENCE,
  },
} as const;

describe('1.0.0 editor tabs through the tab storage', () => {
  it('keeps page tabs and leaves Browser and split tabs out', () => {
    values.set(KEY, JSON.stringify(TABS_WITH_SPACES_V1));
    expect(createEditorTabsStorage('reader').read()).toEqual({
      tabs: [PAGE_TAB, HOSTED_TAB],
      // The saved active tab was a split: the first page takes its place.
      activeTabId: 'tab-page',
      // As 1.0.0 read it: the active split's page names the context.
      contextWorkspaceId: 'ws-hosted',
    });
  });

  it('opens an empty strip when only Browser tabs were saved', () => {
    values.set(KEY, JSON.stringify(BROWSER_ONLY_V1));
    expect(createEditorTabsStorage('reader').read()).toEqual({
      tabs: [],
      activeTabId: null,
      contextWorkspaceId: 'ws-local',
    });
  });

  it('keeps the saved active tab and context when it is a page', () => {
    values.set(
      KEY,
      JSON.stringify({
        ...TABS_WITH_SPACES_V1,
        activeTabId: 'tab-hosted',
        contextWorkspaceId: 'ws-hosted',
        tabActivationHistory: ['tab-browser', 'tab-hosted', 'tab-page'],
      }),
    );
    expect(createEditorTabsStorage('reader').read()).toMatchObject({
      activeTabId: 'tab-hosted',
      contextWorkspaceId: 'ws-hosted',
      tabActivationHistory: ['tab-hosted', 'tab-page'],
    });
  });

  it.each([
    ['no payload', null],
    ['a future version', { ...TABS_WITH_SPACES_V1, version: 2 }],
    [
      'duplicate tab ids',
      {
        ...TABS_WITH_SPACES_V1,
        tabs: [TABS_WITH_SPACES_V1.tabs[0], TABS_WITH_SPACES_V1.tabs[0]],
        activeTabId: 'tab-page',
      },
    ],
    [
      'an unknown tab kind',
      {
        ...BROWSER_ONLY_V1,
        tabs: [{ id: 'x', title: 'x', resource: { kind: 'tools' } }],
        activeTabId: null,
      },
    ],
    ['a non-object', 'tabs'],
  ])('refuses %s with an empty strip', (_name, stored) => {
    values.set(KEY, JSON.stringify(stored));
    expect(createEditorTabsStorage('reader').read()).toEqual({
      tabs: [],
      activeTabId: null,
      contextWorkspaceId: null,
    });
  });

  it('refuses a page whose origin names another workspace', () => {
    values.set(
      KEY,
      JSON.stringify({
        ...TABS_WITH_SPACES_V1,
        tabs: [
          {
            ...HOSTED_TAB,
            resource: { ...HOSTED_TAB.resource, workspaceId: 'ws-local' },
          },
        ],
        activeTabId: null,
      }),
    );
    expect(createEditorTabsStorage('reader').read().tabs).toEqual([]);
  });

  it('does not rewrite the saved source while presenting the current strip', () => {
    const stored = structuredClone(TABS_WITH_SPACES_V1);
    expect(decodeStoredEditorTabs(stored)?.tabs).toHaveLength(2);
    expect(stored).toEqual(TABS_WITH_SPACES_V1);
  });
});

describe('the strip a current client writes', () => {
  it('stays readable by the released 1.0.0 reader', () => {
    const storage = createEditorTabsStorage('reader');
    storage.write({
      tabs: [PAGE_TAB, HOSTED_TAB],
      activeTabId: 'tab-hosted',
      contextWorkspaceId: 'ws-hosted',
      contextWorkspaceKey: 'hosted-key',
      tabActivationHistory: ['tab-page', 'tab-hosted'],
    });
    const written: unknown = JSON.parse(values.get(KEY)!);
    const released = releasedEditorTabsReader.safeParse(written);
    expect(released.success).toBe(true);
    expect(released.data).toMatchObject({
      version: 1,
      tabs: [PAGE_TAB, HOSTED_TAB],
      activeTabId: 'tab-hosted',
      contextWorkspaceId: 'ws-hosted',
    });
    expect(storage.read()).toMatchObject({
      tabs: [PAGE_TAB, HOSTED_TAB],
      activeTabId: 'tab-hosted',
    });
  });
});
