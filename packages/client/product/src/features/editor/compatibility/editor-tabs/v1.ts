import { z } from 'zod';

/**
 * The `editorTabs:<owner>` payload as released 1.0.0 wrote it: version 1, with
 * page (`canvas`), Browser (`browser`) and split/Space (`split`) tabs, the
 * workspace a tab was opened in, the last page per workspace and recent views.
 * Clients after 1.0.0 added `tabActivationHistory`. Origins (`reference`) stay
 * opaque here: the current reader validates them.
 */
const id = z.string().min(1);
const canvas = z.object({
  kind: z.literal('canvas'),
  workspaceId: id,
  pageId: id,
  reference: z.unknown().optional(),
});
const browser = z.object({
  kind: z.literal('browser'),
  contentViewId: id,
  workspaceId: id.optional(),
  reference: z.unknown().optional(),
});
const split = z.object({
  kind: z.literal('split'),
  splitId: id,
  primary: z.discriminatedUnion('kind', [canvas, browser]),
  mainSide: z.enum(['left', 'right']),
  panelSpace: z.literal(true).optional(),
  autoTitle: z.boolean().optional(),
});
export const editorTabsV1Schema = z
  .object({
    version: z.literal(1),
    tabs: z.array(
      z.object({
        id,
        title: z.string(),
        workspaceName: z.string().optional(),
        openedIn: id.optional(),
        resource: z.discriminatedUnion('kind', [canvas, browser, split]),
      }),
    ),
    activeTabId: id.nullable(),
    contextWorkspaceId: id.nullable().optional(),
    contextWorkspaceKey: id.nullable().optional(),
    tabActivationHistory: z.array(id).optional().catch(undefined),
  })
  .superRefine((value, context) => {
    const ids = new Set(value.tabs.map((tab) => tab.id));
    if (
      ids.size !== value.tabs.length ||
      (value.activeTabId !== null && !ids.has(value.activeTabId))
    )
      context.addIssue({ code: 'custom', message: 'Invalid tab identities' });
  });
export type EditorTabsV1 = z.infer<typeof editorTabsV1Schema>;
