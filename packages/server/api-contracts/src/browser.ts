import { z } from 'zod/v4';
import { mcpToolDescriptor } from './mcp-host/toolDescriptor';

const viewId = z.string().min(1).max(1024);
const browserUrl = z.string().min(1).max(8192);
const MAX_SELECTOR_CHARS = 1024;
/** Which element of the page to place; omitted places the whole page. */
const browserPlaceElement = z.strictObject({
  selector: z
    .string()
    .trim()
    .min(1)
    .max(MAX_SELECTOR_CHARS)
    .describe('A CSS selector; its first match is placed.'),
});
export type BrowserPlaceElement = z.infer<typeof browserPlaceElement>;
/** Loads the address hidden; no browser view is opened. */
const BrowserPlaceOnCanvasInputSchema = z.strictObject({
  action: z.literal('place_on_canvas'),
  url: browserUrl.describe('The address to place. It is loaded hidden.'),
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
});
export const BrowserInputSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('open'),
    url: browserUrl.describe(
      'The address to look at. It is loaded hidden at 1440x900 and a screenshot comes back.',
    ),
  }),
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
/** Device/editor transport only. The agent's public browser tool uses open. */
export const BrowserWorkspaceInputSchema = z.union([
  BrowserInputSchema,
  z.strictObject({
    action: z.literal('inspect'),
    url: browserUrl,
  }),
]);
export type BrowserWorkspaceInput = z.infer<typeof BrowserWorkspaceInputSchema>;
export type BrowserExecute = (
  input: BrowserWorkspaceInput,
  operationId: string,
  signal?: AbortSignal,
) => Promise<BrowserExecution>;

/** A page placement waits for its capture, conversion and reveal. */
export const BROWSER_PLACE_ON_CANVAS_TIMEOUT_MS = 120_000;

export const BROWSER_DESCRIPTION =
  'Look at a web page, or place it on the canvas. open loads a URL hidden and returns a screenshot with page details. place_on_canvas brings a web page, or one element of it (element.selector), onto a canvas page (pageId, default the page the user is on) as editable layers, instead of reading it and rebuilding it; it returns the canvas pageId and the placed rootIds, without an image. Supports HTTP and HTTPS, including localhost. Does not start a server.';
export const BROWSER_TOOL = mcpToolDescriptor(
  'browser',
  BROWSER_DESCRIPTION,
  BrowserInputSchema,
  false,
);
