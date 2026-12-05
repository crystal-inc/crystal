import { z } from 'zod';
import { parseStoredWorkspaceRef } from '@/features/workspace-runtime/storedWorkspaceRef';
import { editorStorage, EDITOR_STORAGE_KEYS } from './editorStorage';

const id = z.string().min(1);
const splitShare = z.number().finite().gt(0).lt(1).optional();
const descriptor = z.object({
  viewId: id,
  paneId: id,
  // Content codecs validate their own resource fields; the container owns only identities.
  resource: z
    .object({ kind: id, key: id })
    .passthrough()
    .superRefine((resource, context) => {
      if (resource.kind !== 'canvas' || resource.reference === undefined)
        return;
      try {
        const ref = parseStoredWorkspaceRef(resource.reference);
        if (ref.workspaceId !== resource.workspaceId)
          throw new Error('Reference mismatch');
      } catch {
        context.addIssue({
          code: 'custom',
          message: 'Invalid logical canvas reference',
        });
      }
    }),
});
const tab = z.object({
  descriptor,
  title: z.string().optional(),
  viewState: z.unknown(),
});
const schema = z
  .object({
    version: z.literal(1),
    panes: z.array(
      z.object({
        id,
        hidden: z.boolean(),
        activeViewId: id.nullable(),
        tabActivationHistory: z.array(id).optional().catch(undefined),
        // Absent in spaces saved before panes were anchored to a page.
        anchor: id.nullable().optional(),
        tabs: z.array(tab),
      }),
    ),
    layout: z.object({
      shares: z.record(z.string(), z.number().finite().positive().max(1)),
      maximizedPaneId: id.nullable(),
      panelSpaceSplits: z
        .record(id, z.object({ left: splitShare, top: splitShare }))
        .optional(),
    }),
    mainViews: z.array(z.object({ key: id, viewState: z.unknown() })),
    focusedSpacePanes: z.record(id, id).optional().catch(undefined),
    codeBrowsers: z
      .array(
        z.object({
          workspaceKey: id,
          tabs: z.array(tab),
          activeViewId: id.nullable(),
        }),
      )
      .optional()
      .catch(undefined),
  })
  .superRefine((value, context) => {
    const panes = new Set<string>();
    const views = new Set<string>();
    for (const pane of value.panes) {
      const paneKey = JSON.stringify([pane.id, pane.anchor ?? null]);
      if (panes.has(paneKey))
        context.addIssue({
          code: 'custom',
          message: 'Duplicate or reserved pane',
        });
      panes.add(paneKey);
      for (const content of pane.tabs) {
        const view = content.descriptor;
        if (
          view.viewId === 'main-canvas' ||
          views.has(view.viewId) ||
          view.paneId !== pane.id
        )
          context.addIssue({
            code: 'custom',
            message: 'Duplicate, reserved or misplaced view',
          });
        views.add(view.viewId);
      }
      if (
        pane.activeViewId !== null &&
        !pane.tabs.some(
          (content) => content.descriptor.viewId === pane.activeViewId,
        )
      )
        context.addIssue({
          code: 'custom',
          message: 'Active view is not in its pane',
        });
    }
    const totalShare = Object.values(value.layout.shares).reduce(
      (total, share) => total + share,
      0,
    );
    if (Math.abs(totalShare - 1) > 1e-9)
      context.addIssue({
        code: 'custom',
        message: 'Layout shares are not a normalized partition',
      });
  });

export type SavedEditorSpace = z.infer<typeof schema>;
export type SavedEditorTab = SavedEditorSpace['panes'][number]['tabs'][number];

/** Durable UI organization, scoped to the signed-in owner; canonical documents stay in their store. */
export function createEditorSpaceStorage(ownerId: string) {
  const key = `${EDITOR_STORAGE_KEYS.editorSpace}:${encodeURIComponent(ownerId)}`;
  return {
    read(): SavedEditorSpace | null {
      const parsed = schema.safeParse(editorStorage.get<unknown>(key, null));
      return parsed.success ? parsed.data : null;
    },
    write(value: unknown): void {
      const parsed = schema.safeParse(value);
      if (parsed.success) editorStorage.set(key, parsed.data);
    },
  };
}
