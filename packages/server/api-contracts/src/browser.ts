import { z } from 'zod/v4';
import { mcpToolDescriptor } from './mcp-host/toolDescriptor';

const viewId = z.string().min(1).max(1024);
export const BrowserScreenshotOptionsSchema = z.strictObject({
  viewport: z
    .union([
      z.literal('user'),
      z.strictObject({
        width: z.number().int().positive().max(16384),
        height: z.number().int().positive().max(16384),
      }),
    ])
    .optional()
    .describe(
      'Screenshot viewport in CSS pixels. Defaults to 1440x900; "user" uses the current pane size.',
    ),
  target: z
    .union([
      z.enum(['viewport', 'page']),
      z.strictObject({ selector: z.string().min(1).max(8192) }),
    ])
    .optional()
    .describe(
      'Screenshot area. Defaults to "viewport"; "page" captures the whole page, or use a CSS selector matching exactly one element.',
    ),
});
export type BrowserScreenshotOptions = z.infer<
  typeof BrowserScreenshotOptionsSchema
>;
const browserOpenPlacement = z.enum([
  'new-space',
  'left',
  'right',
  'right-bottom',
]);
export type BrowserOpenPlacement = z.infer<typeof browserOpenPlacement>;
const browserUrl = z.string().min(1).max(8192);
const MAX_SELECTOR_CHARS = 1024;
/** Which element of the page to place; omitted places the whole page. */
const browserPlaceElement = z.union([
  z.strictObject({
    selector: z
      .string()
      .trim()
      .min(1)
      .max(MAX_SELECTOR_CHARS)
      .describe('A CSS selector; its first match is placed.'),
  }),
  z.strictObject({
    point: z
      .strictObject({
        x: z.number().finite().min(0),
        y: z.number().finite().min(0),
      })
      .describe(
        'CSS px in the tab viewport, as in a screenshot of that tab; the element under it is placed. Only with viewId.',
      ),
  }),
]);
export type BrowserPlaceElement = z.infer<typeof browserPlaceElement>;
/** Exactly one source: an open Browser tab, or an address loaded hidden. */
const BrowserPlaceOnCanvasInputSchema = z
  .strictObject({
    action: z.literal('place_on_canvas'),
    viewId: viewId
      .optional()
      .describe('An open Browser tab whose page is placed. Omit with url.'),
    url: browserUrl
      .optional()
      .describe(
        'An address to place. An open tab showing it is reused; otherwise it is loaded hidden, without opening a tab. Omit with viewId.',
      ),
    element: browserPlaceElement
      .optional()
      .describe(
        'Place one element instead of the whole page (laid out at 1440x900).',
      ),
    pageId: z
      .string()
      .min(1)
      .max(512)
      .optional()
      .describe(
        'The canvas page to place it on. Defaults to the page the user is on.',
      ),
  })
  .refine(
    (input) => (input.viewId === undefined) !== (input.url === undefined),
    {
      message: 'place_on_canvas needs exactly one of viewId or url',
    },
  )
  .refine(
    (input) =>
      !(input.element && 'point' in input.element && input.url !== undefined),
    {
      message: 'element.point needs viewId: a point is in a tab viewport',
    },
  );
export const BrowserInputSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('open'),
    url: browserUrl,
    viewId: viewId.optional(),
    placement: browserOpenPlacement
      .optional()
      .describe(
        'Placement for a new tab only. Defaults to the right pane of the active Space, or a new Space when no Space is active. Use "new-space" to always open a new Space. In a split right column, "right" uses the upper pane. Use "right-bottom" to open the lower pane and split the right column if needed.',
      ),
  }),
  z.strictObject({ action: z.literal('list') }),
  z.strictObject({
    action: z.literal('screenshot'),
    viewId,
    ...BrowserScreenshotOptionsSchema.shape,
  }),
  z.strictObject({ action: z.literal('reload'), viewId }),
  BrowserPlaceOnCanvasInputSchema,
]);
export type BrowserInput = z.infer<typeof BrowserInputSchema>;
export const BrowserPageSchema = z.strictObject({
  viewId,
  url: z.string().nullable(),
  title: z.string(),
  loading: z.boolean(),
  selected: z.boolean().optional(),
  visible: z.boolean().optional(),
  focused: z.boolean().optional(),
  spaceId: z.string().min(1).optional(),
  paneId: z.string().min(1).optional(),
  position: z
    .enum(['single', 'left', 'right', 'right-top', 'right-bottom'])
    .optional(),
  codeProject: z
    .strictObject({
      id: z.string().min(1),
      name: z.string(),
    })
    .optional(),
});
export type BrowserPage = z.infer<typeof BrowserPageSchema>;
const nodeId = z.string().min(1).max(512);
/** Where `place_on_canvas` put a page: its canvas page and the placed root layers. */
export const BrowserPlacementSchema = z.strictObject({
  url: z.string().min(1).max(8192),
  name: z.string().max(1024),
  pageId: nodeId,
  rootIds: z.array(nodeId).min(1).max(64),
  view: BrowserPageSchema.optional(),
});
export type BrowserPlacement = z.infer<typeof BrowserPlacementSchema>;
export const BrowserResultSchema = z.union([
  BrowserPageSchema,
  z.strictObject({ views: z.array(BrowserPageSchema) }),
  z.strictObject({ placed: BrowserPlacementSchema }),
]);
export type BrowserResult = z.infer<typeof BrowserResultSchema>;
/** Four MiB of image bytes fit the native eight-MiB frame and MCP body budgets. */
export const BrowserImageSchema = z.strictObject({
  mediaType: z.enum(['image/png', 'image/jpeg']),
  base64: z
    .string()
    .min(1)
    .max(5_592_408)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/),
});
export type BrowserImage = z.infer<typeof BrowserImageSchema>;
export const BrowserExecutionSchema = z.strictObject({
  result: BrowserResultSchema,
  image: BrowserImageSchema.optional(),
});
export type BrowserExecution = z.infer<typeof BrowserExecutionSchema>;
export type BrowserExecute = (
  input: BrowserInput,
  operationId: string,
  signal?: AbortSignal,
) => Promise<BrowserExecution>;

/** Device/editor transport only. The agent's public browser tool still uses open. */
export const BrowserWorkspaceInputSchema = z.union([
  BrowserInputSchema,
  z.strictObject({
    action: z.literal('inspect'),
    url: browserUrl,
  }),
]);
export type BrowserWorkspaceInput = z.infer<typeof BrowserWorkspaceInputSchema>;
export type BrowserWorkspaceInspect = (
  url: string,
  operationId: string,
  signal?: AbortSignal,
) => Promise<BrowserExecution>;

/** A page placement waits for its capture, conversion and reveal. */
export const BROWSER_PLACE_ON_CANVAS_TIMEOUT_MS = 120_000;

export const BROWSER_DESCRIPTION =
  'Open a URL, list browser tabs, take screenshots, reload, or place a web page on the canvas. Use place_on_canvas with a url or a viewId to bring a web page, or one element of it (element.selector, or element.point in a tab), onto a canvas page (pageId, default the page the user is on) as editable layers, instead of reading it and rebuilding it; it returns the canvas pageId and the placed rootIds, without an image. Open, screenshot and reload return an image and page details. Omit viewId only when opening a new tab. New tabs open in the right pane of the active Space by default, or in a new Space if none is active. Use placement to choose a pane or a new Space. Supports HTTP and HTTPS, including localhost. Does not start a server.';
export const BROWSER_TOOL = mcpToolDescriptor(
  'browser',
  BROWSER_DESCRIPTION,
  BrowserInputSchema,
  false,
);
