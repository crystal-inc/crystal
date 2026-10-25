import { z } from 'zod';
import { editorStorage, EDITOR_STORAGE_KEYS } from './editorStorage';
const id = z.string().min(1);
const canvas = z.object({
  kind: z.literal('canvas'),
  workspaceId: id,
  pageId: id,
});
const browser = z.object({ kind: z.literal('browser'), contentViewId: id });
const schema = z
  .object({
    version: z.literal(1),
    tabs: z.array(
      z.object({
        id,
        title: z.string(),
        workspaceName: z.string().optional(),
        resource: z.discriminatedUnion('kind', [
          canvas,
          browser,
          z.object({
            kind: z.literal('split'),
            splitId: id,
            primary: z.discriminatedUnion('kind', [canvas, browser]),
            mainSide: z.enum(['left', 'right']),
          }),
        ]),
      }),
    ),
    activeTabId: id.nullable(),
    contextWorkspaceId: id.nullable().optional(),
  })
  .superRefine((value, context) => {
    const ids = new Set(value.tabs.map((tab) => tab.id));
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
      return {
        ...result.data,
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
      editorStorage.set(key, { version: 1, ...snapshot });
    },
  };
}
