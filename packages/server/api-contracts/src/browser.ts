import { z } from 'zod/v4';
import type { CanonicalJsonValue } from '@repo/shared';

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
export const BrowserInputSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('open'),
    url: z.string().min(1).max(8192),
    viewId: viewId.optional(),
  }),
  z.strictObject({ action: z.literal('list') }),
  z.strictObject({
    action: z.literal('screenshot'),
    viewId,
    ...BrowserScreenshotOptionsSchema.shape,
  }),
  z.strictObject({ action: z.literal('reload'), viewId }),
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
export const BrowserResultSchema = z.union([
  BrowserPageSchema,
  z.strictObject({ views: z.array(BrowserPageSchema) }),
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
export const BROWSER_DESCRIPTION =
  'Open a URL, list browser tabs, take screenshots, or reload. Open, screenshot and reload return an image and page details. Omit viewId only when opening a new tab. Supports HTTP and HTTPS, including localhost. Does not start a server.';
const { $schema: _dialect, ...inputJsonSchema } = z.toJSONSchema(
  BrowserInputSchema,
  { target: 'draft-7' },
);
export const BROWSER_TOOL = {
  name: 'browser',
  description: BROWSER_DESCRIPTION,
  inputJsonSchema: inputJsonSchema as Readonly<
    Record<string, CanonicalJsonValue>
  >,
  readOnly: false,
};
