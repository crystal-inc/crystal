import { z } from 'zod/v4';
import type { CanonicalJsonValue } from '@repo/shared';

const viewId = z.string().min(1).max(1024);
export const BrowserInputSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('open'),
    url: z.string().min(1).max(8192),
    viewId: viewId.optional(),
  }),
  z.strictObject({ action: z.literal('list') }),
  z.strictObject({ action: z.literal('screenshot'), viewId }),
  z.strictObject({ action: z.literal('reload'), viewId }),
]);
export type BrowserInput = z.infer<typeof BrowserInputSchema>;
export const BrowserPageSchema = z.strictObject({
  viewId,
  url: z.string().nullable(),
  title: z.string(),
  loading: z.boolean(),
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
  "Open a URL in a visible workspace browser tab, list tabs, capture a tab's current viewport, or reload it. Open, screenshot and reload return an image and current page details. Omit viewId when opening a new tab; provide it to reuse a tab. Supports HTTP and HTTPS, including localhost. Does not start a server.";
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
