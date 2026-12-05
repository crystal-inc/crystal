import { SPACES_ENABLED } from '@/features/editor/core/editor-tabs/spacesEnabled';
import { afterEach, expect, it } from 'vitest';
import {
  createEditorTabs,
  editorTabAnchor,
} from '@/features/editor/core/editor-tabs/editorTabs';
import { projectTabStrip } from '@/features/editor/core/editor-tabs/tabStripProjection';
import { createEditorTabsStorage } from '@/features/editor/core/storage/editorTabsStorage';
import {
  persistWorkspaceRef,
  storedWorkspaceRefKey,
  type StoredWorkspaceRef,
} from '@/features/workspace-runtime/storedWorkspaceRef';

const references: StoredWorkspaceRef[] = [
  {
    workspaceId: 'same-id',
    origin: { kind: 'local', accountId: 'reader', libraryId: 'a' },
  },
  {
    workspaceId: 'same-id',
    origin: { kind: 'local', accountId: 'reader', libraryId: 'b' },
  },
  persistWorkspaceRef({
    workspaceId: 'same-id',
    origin: {
      kind: 'hosted',
      accountId: 'reader',
      endpoint: 'https://api.example.test/',
      sessionId: 'live-session-proof',
    },
  }),
];
afterEach(() => localStorage.clear());

it('restores mixed recent views in visit order for the same file', () => {
  const storage = createEditorTabsStorage('reader');
  const tabs = createEditorTabs(storage.read(), storage.write);
  const reference = references[0]!;
  const key = storedWorkspaceRefKey(reference);
  const page = {
    kind: 'canvas',
    workspaceId: reference.workspaceId,
    pageId: 'page',
    reference,
    title: 'Canvas',
  } as const;
  const web = {
    kind: 'web',
    url: 'https://example.test/',
    title: 'Website',
  } as const;
  tabs.rememberView(key, page);
  tabs.rememberView(key, web);
  tabs.rememberView(key, page);
  expect(storage.read()).toMatchObject({ recentViews: { [key]: [page, web] } });
});
it.skipIf(!SPACES_ENABLED)(
  'keeps a browser tab attached to its exact workspace origin across activation and reopen',
  () => {
    const storage = createEditorTabsStorage('reader');
    const tabs = createEditorTabs(storage.read(), storage.write);
    const canvas = tabs.open(
      {
        kind: 'canvas',
        workspaceId: 'same-id',
        pageId: 'same-page',
        reference: references[0],
      },
      'Local file',
    );
    const browser = tabs.open(
      {
        kind: 'browser',
        contentViewId: 'browser-view',
        workspaceId: 'same-id',
        reference: references[2],
      },
      'Project preview',
    );
    expect(tabs.getSnapshot().contextWorkspaceKey).toBe(
      storedWorkspaceRefKey(references[2]!),
    );
    tabs.activate(canvas.id);
    tabs.activate(browser.id);
    expect(tabs.getSnapshot().contextWorkspaceKey).toBe(
      storedWorkspaceRefKey(references[2]!),
    );
    expect(
      storage.read().tabs.find((tab) => tab.id === browser.id)?.resource,
    ).toEqual(browser.resource);
    expect(() =>
      tabs.open(
        {
          kind: 'browser',
          contentViewId: 'wrong-owner',
          workspaceId: 'other-id',
          reference: references[2],
        },
        'Invalid preview',
      ),
    ).toThrow();
  },
);
it('adopts a confirmed legacy Full tab without changing its id and never claims it for a local library', () => {
  const tabs = createEditorTabs(
    { tabs: [], activeTabId: null, contextWorkspaceId: null },
    () => {},
  );
  const legacy = tabs.open(
    { kind: 'canvas', workspaceId: 'same-id', pageId: 'same-page' },
    'Page',
  );
  expect(() => tabs.adoptLegacyWorkspace('same-id', references[0]!)).toThrow();
  tabs.adoptLegacyWorkspace('same-id', references[2]!);
  const adopted = tabs.open(
    {
      kind: 'canvas',
      workspaceId: 'same-id',
      pageId: 'same-page',
      reference: references[2],
    },
    'Page',
  );
  expect(adopted.id).toBe(legacy.id);
  expect(tabs.getSnapshot().tabs).toHaveLength(1);
});
it('keeps main tabs, pane anchors and workspace groups distinct for identical ids in three origins', () => {
  const tabs = createEditorTabs(
    { tabs: [], activeTabId: null, contextWorkspaceId: null },
    () => {},
  );
  const opened = references.map((reference) =>
    tabs.open(
      {
        kind: 'canvas',
        workspaceId: 'same-id',
        pageId: 'same-page',
        reference,
      },
      'Page',
    ),
  );
  expect(tabs.getSnapshot().tabs).toHaveLength(3);
  expect(new Set(opened.map((tab) => tab.id)).size).toBe(3);
  expect(new Set(opened.map(editorTabAnchor)).size).toBe(3);
  expect(projectTabStrip(tabs.getSnapshot().tabs).sections).toHaveLength(3);
  tabs.updateWorkspace('same-id', [], undefined, references[0]);
  expect(tabs.getSnapshot().tabs.map((tab) => tab.id)).toEqual(
    opened.slice(1).map((tab) => tab.id),
  );
});

it('persists logical origins in the current main tab format without retaining a server session', () => {
  const storage = createEditorTabsStorage('reader');
  const tabs = createEditorTabs(storage.read(), storage.write);
  for (const reference of references)
    tabs.open(
      {
        kind: 'canvas',
        workspaceId: 'same-id',
        pageId: 'same-page',
        reference,
      },
      'Page',
    );
  const cold = createEditorTabsStorage('reader').read();
  expect(
    cold.tabs.map((tab) =>
      tab.resource.kind === 'canvas' ? tab.resource.reference : null,
    ),
  ).toEqual(references);
  expect(
    Array.from(
      { length: localStorage.length },
      (_, index) => localStorage.getItem(localStorage.key(index)!) ?? '',
    ).join(''),
  ).not.toContain('live-session-proof');
  expect(cold.tabs).toHaveLength(3);
});

it('refuses a stored tab whose origin names a different document', () => {
  const storage = createEditorTabsStorage('reader');
  const bad = {
    tabs: [
      {
        id: 'tab',
        title: 'Page',
        resource: {
          kind: 'canvas',
          workspaceId: 'same-id',
          pageId: 'page',
          reference: { ...references[0], workspaceId: 'another-file' },
        },
      },
    ],
    activeTabId: 'tab',
  };
  expect(() => storage.write(bad)).toThrow();
  expect(storage.read().tabs).toEqual([]);
});
