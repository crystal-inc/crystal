import { z } from 'zod/v4';

/*
 * Frozen browser tool shapes from before the built-in browser view was
 * removed. Provenance: the 1.0.0 release (`release.json` api-contracts tree
 * 7d514eed, present at commit 435454e3c) admitted `open` with `viewId` and
 * `placement`, `list`, `screenshot` and `reload`. `place_on_canvas` with a
 * `viewId` or an `element.point` was added after 1.0.0 and was deployed until
 * this removal. Keep these literal: they do not follow the current schema.
 */

const viewId = z.string().min(1).max(1024);
const url = z.string().min(1).max(8192);
const position = z.enum([
  'single',
  'left',
  'right',
  'right-top',
  'right-bottom',
]);

const openV1 = z.strictObject({
  action: z.literal('open'),
  url,
  viewId: viewId.optional(),
  placement: z.enum(['new-space', 'left', 'right', 'right-bottom']).optional(),
});

const screenshotV1 = z.strictObject({
  action: z.literal('screenshot'),
  viewId,
  viewport: z
    .union([
      z.literal('user'),
      z.strictObject({
        width: z.number().int().positive().max(16384),
        height: z.number().int().positive().max(16384),
      }),
    ])
    .optional(),
  target: z
    .union([
      z.enum(['viewport', 'page']),
      z.strictObject({ selector: z.string().min(1).max(8192) }),
    ])
    .optional(),
});

const placeOnCanvasV1 = z
  .strictObject({
    action: z.literal('place_on_canvas'),
    viewId: viewId.optional(),
    url: url.optional(),
    element: z
      .union([
        z.strictObject({ selector: z.string().trim().min(1).max(1024) }),
        z.strictObject({
          point: z.strictObject({
            x: z.number().finite().min(0),
            y: z.number().finite().min(0),
          }),
        }),
      ])
      .optional(),
    pageId: z.string().min(1).max(512).optional(),
  })
  .refine((input) => (input.viewId === undefined) !== (input.url === undefined))
  .refine(
    (input) =>
      !(input.element && 'point' in input.element && input.url !== undefined),
  );

export const BrowserInputV1Schema = z.union([
  openV1,
  z.strictObject({ action: z.literal('list') }),
  screenshotV1,
  z.strictObject({ action: z.literal('reload'), viewId }),
  placeOnCanvasV1,
]);
export type BrowserInputV1 = z.infer<typeof BrowserInputV1Schema>;

/** A page as a client with browser views reported it, with its Space pane. */
const pageV1 = z.strictObject({
  viewId,
  url: z.string().nullable(),
  title: z.string(),
  loading: z.boolean(),
  selected: z.boolean().optional(),
  visible: z.boolean().optional(),
  focused: z.boolean().optional(),
  spaceId: z.string().min(1).optional(),
  paneId: z.string().min(1).optional(),
  position: position.optional(),
  codeProject: z
    .strictObject({ id: z.string().min(1), name: z.string() })
    .optional(),
});
export type BrowserPageV1 = z.infer<typeof pageV1>;

const nodeId = z.string().min(1).max(512);
export const BrowserExecutionV1Schema = z.strictObject({
  result: z.union([
    pageV1,
    z.strictObject({ views: z.array(pageV1) }),
    z.strictObject({
      placed: z.strictObject({
        url: z.string().min(1).max(8192),
        name: z.string().max(1024),
        pageId: nodeId,
        rootIds: z.array(nodeId).min(1).max(64),
        view: pageV1.optional(),
      }),
    }),
  ]),
  image: z
    .strictObject({
      mediaType: z.enum(['image/png', 'image/jpeg']),
      base64: z
        .string()
        .min(1)
        .max(5_592_408)
        .regex(/^[A-Za-z0-9+/]+={0,2}$/),
    })
    .optional(),
});
export type BrowserExecutionV1 = z.infer<typeof BrowserExecutionV1Schema>;
