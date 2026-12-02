import { z } from 'zod/v4';
import { mcpToolDescriptor } from '../toolDescriptor';

export const NAVIGATE_TOOL_LIMITS = {
  maxNodes: 256,
  maxPages: 100,
} as const;

const id = z.string().min(1).max(256);
const ids = z.array(id).max(NAVIGATE_TOOL_LIMITS.maxNodes);

export const NavigateInputSchema = z.strictObject({
  pageId: id
    .optional()
    .describe('Show this page. Implied by select/zoomTo node ids.'),
  select: ids
    .optional()
    .describe(
      'Replace the user’s selection with these elements (all on one page); [] clears it.',
    ),
  zoomTo: z
    .union([z.enum(['selection', 'page']), ids.min(1)])
    .optional()
    .describe(
      'Frame these elements, the selection, or the whole page in the viewport.',
    ),
});
export type NavigateInput = z.infer<typeof NavigateInputSchema>;

const bounds = z.strictObject({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});
export const NavigateResultSchema = z.strictObject({
  page: z.strictObject({ id: z.string(), name: z.string() }).nullable(),
  pages: z.array(z.strictObject({ id: z.string(), name: z.string() })),
  selection: z.array(z.string()),
  /** The camera after this call: screen = world × scale + (x, y). */
  viewport: z.strictObject({ x: z.number(), y: z.number(), scale: z.number() }),
  /** The part of the page the user can see, in world units. */
  visibleBounds: bounds.nullable(),
  /** With zoomTo: false when nothing could be framed (no size, or the canvas is not on screen). */
  framed: z.boolean().optional(),
});
export type NavigateResult = z.infer<typeof NavigateResultSchema>;

export const NAVIGATE_DESCRIPTION =
  'Drive the user’s editor view: show a page, select elements, frame elements (or the selection/page) in the viewport. Every call reports the shown page, the page list, the selection and the visible area in world units; call it with no arguments to only read them. It changes the view, never the document.';
export const NAVIGATE_TOOL = mcpToolDescriptor(
  'navigate',
  NAVIGATE_DESCRIPTION,
  NavigateInputSchema,
  false,
);
