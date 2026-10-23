import { z } from 'zod';
import { editorStorage, EDITOR_STORAGE_KEYS } from './editorStorage';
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
const schema = z
  .object({
    version: z.literal(1),
    tabs: z.array(
      z.object({
        id,
        title: z.string(),
        workspaceName: z.string().optional(),
        resource: z.discriminatedUnion('kind', [
          z.object({
            kind: z.literal('canvas'),
            workspaceId: id,
            pageId: id,
            reference: reference.optional(),
          }),
          z.object({
            kind: z.literal('browser'),
            contentViewId: id,
            workspaceId: id.optional(),
            reference: reference.optional(),
          }),
        ]),
      }),
    ),
    activeTabId: id.nullable(),
    contextWorkspaceId: id.nullable().optional(),
    contextWorkspaceKey: id.nullable().optional(),
  })
  .superRefine((value, context) => {
    const ids = new Set(value.tabs.map((tab) => tab.id));
    for (const tab of value.tabs) {
      if (
        tab.resource.reference &&
        tab.resource.reference.workspaceId !== tab.resource.workspaceId
      )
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
      return {
        ...result.data,
        contextWorkspaceId:
          result.data.contextWorkspaceId ??
          (active?.kind === 'canvas' ? active.workspaceId : null),
      };
    },
    write(snapshot: { tabs: readonly unknown[]; activeTabId: string | null }) {
      editorStorage.set(key, schema.parse({ version: 1, ...snapshot }));
    },
  };
}
