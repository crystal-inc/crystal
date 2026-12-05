import { z } from 'zod';
import { editorStorage, EDITOR_STORAGE_KEYS } from './editorStorage';
import { SPACES_ENABLED } from '../editor-tabs/spacesEnabled';
import { parseStoredWorkspaceRef } from '@/features/workspace-runtime/storedWorkspaceRef';
const id = z.string().min(1);
const reference = z.unknown().transform((value, context) => {
  try {
    return parseStoredWorkspaceRef(value);
  } catch {
    context.addIssue({ code: 'custom', message: 'Invalid tab origin' });
    return z.NEVER;
  }
});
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
const schema = z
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
    lastTabByWorkspace: z.record(id, id).optional().catch(undefined),
    tabActivationHistory: z.array(id).optional().catch(undefined),
    lastPageByWorkspace: z.record(id, id).optional().catch(undefined),
    recentViews: z
      .record(
        id,
        z.array(
          z.discriminatedUnion('kind', [
            canvas.extend({ title: z.string() }),
            z.object({
              kind: z.literal('web'),
              url: z.string().url(),
              title: z.string(),
            }),
            z.object({
              kind: z.literal('code-project'),
              workspaceId: id,
              projectId: id,
              title: z.string(),
            }),
          ]),
        ),
      )
      .optional()
      .catch(undefined),
  })
  .superRefine((value, context) => {
    const ids = new Set(value.tabs.map((tab) => tab.id));
    for (const tab of value.tabs) {
      const view =
        tab.resource.kind === 'split' ? tab.resource.primary : tab.resource;
      if (view.reference && view.reference.workspaceId !== view.workspaceId)
        context.addIssue({
          code: 'custom',
          message: 'Tab origin names another workspace',
        });
    }
    if (
      ids.size !== value.tabs.length ||
      (value.activeTabId !== null && !ids.has(value.activeTabId))
    )
      context.addIssue({ code: 'custom', message: 'Invalid tab identities' });
  });
export function createEditorTabsStorage(ownerId: string) {
  const key = `${EDITOR_STORAGE_KEYS.editorTabs}:${encodeURIComponent(ownerId)}`;
  return {
    read() {
      const result = schema.safeParse(editorStorage.get<unknown>(key, null));
      if (!result.success)
        return { tabs: [], activeTabId: null, contextWorkspaceId: null };
      const active = result.data.tabs.find(
        (tab) => tab.id === result.data.activeTabId,
      )?.resource;
      // With Spaces off, saved browser and split tabs are not restored.
      const tabs = SPACES_ENABLED
        ? result.data.tabs
        : result.data.tabs.filter((tab) => tab.resource.kind === 'canvas');
      const kept = new Set(tabs.map((tab) => tab.id));
      const activeKept =
        result.data.activeTabId !== null && kept.has(result.data.activeTabId);
      return {
        ...result.data,
        tabs,
        activeTabId: activeKept
          ? result.data.activeTabId
          : (tabs[0]?.id ?? null),
        tabActivationHistory: result.data.tabActivationHistory?.filter((id) =>
          kept.has(id),
        ),
        contextWorkspaceId:
          result.data.contextWorkspaceId ??
          (active?.kind === 'canvas'
            ? active.workspaceId
            : active?.kind === 'split' && active.primary.kind === 'canvas'
              ? active.primary.workspaceId
              : null),
      };
    },
    write(snapshot: { tabs: readonly unknown[]; activeTabId: string | null }) {
      editorStorage.set(key, schema.parse({ version: 1, ...snapshot }));
    },
  };
}
