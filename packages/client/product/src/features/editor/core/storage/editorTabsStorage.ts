import { z } from 'zod';
import { editorStorage, EDITOR_STORAGE_KEYS } from './editorStorage';
import { decodeStoredEditorTabs } from '@/features/editor/compatibility/editor-tabs/index';
import { parseStoredWorkspaceRef } from '@/features/workspace-runtime/storedWorkspaceRef';
import type { EditorTabsSnapshot } from '../editor-tabs/editorTabs';

const id = z.string().min(1);
const reference = z.unknown().transform((value, context) => {
  try {
    return parseStoredWorkspaceRef(value);
  } catch {
    context.addIssue({ code: 'custom', message: 'Invalid tab origin' });
    return z.NEVER;
  }
});
/**
 * The saved strip: version 1, page tabs only. Released 1.0.0 reads this
 * envelope as it is, so a client going back keeps its tabs.
 */
const schema = z
  .object({
    version: z.literal(1),
    tabs: z.array(
      z.object({
        id,
        title: z.string(),
        workspaceName: z.string().optional(),
        resource: z.object({
          kind: z.literal('canvas'),
          workspaceId: id,
          pageId: id,
          reference: reference.optional(),
        }),
      }),
    ),
    activeTabId: id.nullable(),
    contextWorkspaceId: id.nullable(),
    contextWorkspaceKey: id.nullable().optional(),
    tabActivationHistory: z.array(id).optional(),
  })
  .superRefine((value, context) => {
    const ids = new Set(value.tabs.map((tab) => tab.id));
    for (const { resource } of value.tabs)
      if (
        resource.reference &&
        resource.reference.workspaceId !== resource.workspaceId
      )
        context.addIssue({
          code: 'custom',
          message: 'Tab origin names another workspace',
        });
    if (
      ids.size !== value.tabs.length ||
      (value.activeTabId !== null && !ids.has(value.activeTabId))
    )
      context.addIssue({ code: 'custom', message: 'Invalid tab identities' });
  });
const EMPTY: EditorTabsSnapshot = {
  tabs: [],
  activeTabId: null,
  contextWorkspaceId: null,
};
export function createEditorTabsStorage(ownerId: string) {
  const key = `${EDITOR_STORAGE_KEYS.editorTabs}:${encodeURIComponent(ownerId)}`;
  return {
    read(): EditorTabsSnapshot {
      const result = schema.safeParse(
        decodeStoredEditorTabs(editorStorage.get<unknown>(key, null)),
      );
      if (!result.success) return EMPTY;
      const { version: _version, ...snapshot } = result.data;
      return snapshot;
    },
    write(snapshot: EditorTabsSnapshot) {
      editorStorage.set(key, schema.parse({ version: 1, ...snapshot }));
    },
  };
}
