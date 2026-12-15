import { z } from 'zod';

/*
 * The editor context as the 1.0.0 release sent and journalled it
 * (`release.json` api-contracts tree 7d514eed, present at commit 435454e3c):
 * the current page and selection, plus an optional `space` naming the Space's
 * panes. Kept literal; it does not follow the current schema.
 */

const documentId = z.string().trim().min(1).max(512);
const nodeId = z.string().min(1).max(512);
const MAX_SELECTED_IDS = 256;

const spacePaneV1 = z.strictObject({
  id: nodeId,
  position: z.enum(['single', 'left', 'right', 'right-top', 'right-bottom']),
  view: z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('canvas'),
      documentId,
      pageId: nodeId,
      title: z.string().max(512),
      selectedIds: z.array(nodeId).max(MAX_SELECTED_IDS),
      viewport: z
        .strictObject({
          x: z.number(),
          y: z.number(),
          width: z.number().positive(),
          height: z.number().positive(),
        })
        .optional(),
    }),
    z.strictObject({
      kind: z.literal('browser'),
      viewId: z.string().min(1).max(1024),
      title: z.string().max(512),
      url: z.string().max(8192).nullable(),
    }),
    z.strictObject({ kind: z.literal('empty') }),
  ]),
});

export const AgentEditorContextV1Schema = z.strictObject({
  pageId: nodeId.nullable(),
  selectedIds: z.array(nodeId).max(MAX_SELECTED_IDS),
  space: z
    .strictObject({
      id: z.string().min(1).max(1024),
      panes: z
        .array(spacePaneV1)
        .max(3)
        .refine(
          (panes) =>
            new Set(panes.map((pane) => pane.id)).size === panes.length &&
            new Set(panes.map((pane) => pane.position)).size === panes.length,
        ),
    })
    .optional(),
});
