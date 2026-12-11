import { z } from 'zod';

/**
 * Released 1.0.0 `editorTabs:<owner>` payloads and reader.
 *
 * Provenance: testing/compatibility/releases/1.0.0/release.json records source
 * commit fb96bb468, which is not in this history; commit 435454e3c matches every
 * recorded `sourceTrees` hash, and its
 * `packages/client/product/src/features/editor/core/storage/editorTabsStorage.ts`
 * is the writer and reader below. Payloads are literal and frozen: do not build
 * them from current factories.
 */

/** A hosted origin as 1.0.0 persisted it: no live session id. */
export const HOSTED_REFERENCE = {
  workspaceId: 'ws-hosted',
  origin: {
    kind: 'hosted',
    accountId: 'account-1',
    endpoint: 'https://api.example.test/',
  },
} as const;

/** Page, Browser and split (Space) tabs, with the active tab on a split. */
export const TABS_WITH_SPACES_V1 = {
  version: 1,
  tabs: [
    {
      id: 'tab-page',
      title: 'Home',
      workspaceName: 'Marketing site',
      openedIn: 'ws-local',
      resource: { kind: 'canvas', workspaceId: 'ws-local', pageId: 'page-1' },
    },
    {
      id: 'tab-browser',
      title: 'example.com',
      openedIn: 'ws-local',
      resource: {
        kind: 'browser',
        contentViewId: 'view-browser',
        workspaceId: 'ws-local',
      },
    },
    {
      id: 'tab-split',
      title: 'Home · Docs',
      openedIn: 'ws-hosted',
      resource: {
        kind: 'split',
        splitId: 'split-1',
        primary: {
          kind: 'canvas',
          workspaceId: 'ws-hosted',
          pageId: 'page-2',
          reference: HOSTED_REFERENCE,
        },
        mainSide: 'right',
        panelSpace: true,
        autoTitle: true,
      },
    },
    {
      id: 'tab-hosted',
      title: 'Pricing',
      workspaceName: 'Hosted file',
      resource: {
        kind: 'canvas',
        workspaceId: 'ws-hosted',
        pageId: 'page-3',
        reference: HOSTED_REFERENCE,
      },
    },
  ],
  activeTabId: 'tab-split',
  contextWorkspaceId: null,
  lastPageByWorkspace: { 'ws-local': 'page-1' },
  recentViews: {
    'ws-local': [
      {
        kind: 'canvas',
        workspaceId: 'ws-local',
        pageId: 'page-1',
        title: 'Home',
      },
      { kind: 'web', url: 'https://example.com/', title: 'example.com' },
      {
        kind: 'code-project',
        workspaceId: 'ws-local',
        projectId: 'project-1',
        title: 'Landing',
      },
    ],
  },
};

/** Only Browser tabs, the active one included, and no saved context workspace. */
export const BROWSER_ONLY_V1 = {
  version: 1,
  tabs: [
    {
      id: 'tab-browser',
      title: 'example.com',
      resource: {
        kind: 'browser',
        contentViewId: 'view-browser',
        workspaceId: 'ws-local',
      },
    },
  ],
  activeTabId: 'tab-browser',
};

const id = z.string().min(1);
const reference = z.unknown();
const canvas = z.object({
  kind: z.literal('canvas'),
  workspaceId: id,
  pageId: id,
  reference: reference.optional(),
});
const browser = z.object({
  kind: z.literal('browser'),
  contentViewId: id,
  workspaceId: id.optional(),
  reference: reference.optional(),
});

/**
 * The 1.0.0 reader's envelope schema, frozen. Its origin check
 * (`parseStoredWorkspaceRef`) is left to the current reader, which applies the
 * same rule; everything else is as released.
 */
export const releasedEditorTabsReader = z
  .object({
    version: z.literal(1),
    tabs: z.array(
      z.object({
        id,
        title: z.string(),
        workspaceName: z.string().optional(),
        openedIn: id.optional(),
        resource: z.discriminatedUnion('kind', [
          canvas,
          browser,
          z.object({
            kind: z.literal('split'),
            splitId: id,
            primary: z.discriminatedUnion('kind', [canvas, browser]),
            mainSide: z.enum(['left', 'right']),
            panelSpace: z.literal(true).optional(),
            autoTitle: z.boolean().optional(),
          }),
        ]),
      }),
    ),
    activeTabId: id.nullable(),
    contextWorkspaceId: id.nullable().optional(),
    contextWorkspaceKey: id.nullable().optional(),
    lastPageByWorkspace: z.record(id, id).optional().catch(undefined),
    recentViews: z.unknown().optional(),
  })
  .superRefine((value, context) => {
    const ids = new Set(value.tabs.map((tab) => tab.id));
    if (
      ids.size !== value.tabs.length ||
      (value.activeTabId !== null && !ids.has(value.activeTabId))
    )
      context.addIssue({ code: 'custom', message: 'Invalid tab identities' });
  });
