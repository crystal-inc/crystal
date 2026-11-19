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
const browserOpenPlacement = z.enum([
  'new-space',
  'left',
  'right',
  'right-bottom',
]);
export type BrowserOpenPlacement = z.infer<typeof browserOpenPlacement>;
export const BrowserInputSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('open'),
    url: z.string().min(1).max(8192),
    viewId: viewId.optional(),
    placement: browserOpenPlacement
      .optional()
      .describe(
        'Placement for a new tab in Design mode only. Defaults to the right pane of the active Space, or a new Space when no Space is active. Use "new-space" to always open a new Space. In a split right column, "right" uses the upper pane. Use "right-bottom" to open the lower pane and split the right column if needed. In Code mode, new tabs always open in the Code preview.',
      ),
  }),
  z.strictObject({ action: z.literal('list') }),
  z.strictObject({
    action: z.literal('screenshot'),
    viewId,
    ...BrowserScreenshotOptionsSchema.shape,
  }),
  z.strictObject({
    action: z.literal('screenshot_url'),
    url: z.string().min(1).max(8192),
    viewport: z
      .strictObject({
        width: z.number().int().positive().max(4096),
        height: z.number().int().positive().max(4096),
      })
      .optional(),
  }),
  z.strictObject({ action: z.literal('reload'), viewId }),
]);
export type BrowserInput = z.infer<typeof BrowserInputSchema>;

const importSelector = z.string().trim().min(1).max(1024);
const loopbackPreview = z
  .url()
  .max(8192)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        (url.protocol === 'http:' || url.protocol === 'https:') &&
        ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
        !url.username &&
        !url.password
      );
    } catch {
      return false;
    }
  }, 'Use an HTTP(S) loopback preview URL.');

export const BrowserImportViewSchema = z.strictObject({
  url: loopbackPreview,
  name: z.string().trim().min(1).max(180),
  area: z
    .enum(['viewport', 'page'])
    .optional()
    .describe(
      'Capture the viewport by default. Use page for a scrolling document when the required state survives scrolling.',
    ),
  viewport: z
    .strictObject({
      width: z.number().int().min(200).max(4096),
      height: z.number().int().min(200).max(4096),
    })
    .optional(),
  steps: z
    .array(
      z.discriminatedUnion('action', [
        z.strictObject({
          action: z.literal('click'),
          selector: importSelector,
        }),
        z.strictObject({
          action: z.literal('fill'),
          selector: importSelector,
          value: z.string().max(4096),
        }),
      ]),
    )
    .max(16)
    .optional(),
  expect: z
    .strictObject({
      selector: importSelector,
      text: z.string().trim().min(1).max(512).optional(),
    })
    .describe(
      'A unique visible element that distinguishes this state from a loading, login or error screen.',
    ),
});
export type BrowserImportView = z.infer<typeof BrowserImportViewSchema>;

const codeViewName = BrowserImportViewSchema.shape.name;
const codeViewFormat = z.enum(['svg', 'layers']);
const codeViewArtifactPath = z.string().trim().min(1).max(2048);
const codeViewWarnings = z.array(z.string().trim().min(1).max(256)).max(12);
export const CodeViewArtifactSourceSchema = z.strictObject({
  name: codeViewName,
  artifact: z.strictObject({
    format: codeViewFormat,
    path: codeViewArtifactPath,
  }),
  warnings: codeViewWarnings
    .optional()
    .describe('Known missing layers or layout approximations in this export.'),
});
export type CodeViewArtifactSource = z.infer<
  typeof CodeViewArtifactSourceSchema
>;

export const ImportCodeViewsInputSchema = z.strictObject({
  views: z
    .array(z.union([BrowserImportViewSchema, CodeViewArtifactSourceSchema]))
    .min(1)
    .max(8),
});
export type ImportCodeViewsInput = z.infer<typeof ImportCodeViewsInputSchema>;

export const CODE_VIEW_ARTIFACT_MAX_BYTES = 2 * 1024 * 1024;
export const CODE_VIEW_BATCH_MAX_BYTES = 4 * 1024 * 1024;
const resolvedCodeViewSchema = z.union([
  BrowserImportViewSchema,
  z.strictObject({
    name: codeViewName,
    artifact: z.strictObject({
      format: codeViewFormat,
      content: z.string().min(1).max(CODE_VIEW_ARTIFACT_MAX_BYTES),
    }),
    warnings: codeViewWarnings.optional(),
  }),
  z.strictObject({ name: codeViewName, error: z.string().max(256) }),
]);
export const BrowserImportViewsSchema = z.strictObject({
  action: z.literal('import_views'),
  views: z.array(resolvedCodeViewSchema).min(1).max(8),
});
export type BrowserImportViews = z.infer<typeof BrowserImportViewsSchema>;

const importViewIdentity = {
  name: BrowserImportViewSchema.shape.name,
  url: loopbackPreview.optional(),
};
export const BrowserImportedViewSchema = z.discriminatedUnion('status', [
  z.strictObject({
    ...importViewIdentity,
    status: z.literal('imported'),
    rootIds: z.array(z.string().min(1)).min(1),
    warnings: z.array(z.string().max(256)).max(12),
  }),
  z.strictObject({
    ...importViewIdentity,
    status: z.literal('failed'),
    reason: z.string().max(256),
  }),
]);
export type BrowserImportedView = z.infer<typeof BrowserImportedViewSchema>;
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
export const BrowserResultSchema = z.union([
  BrowserPageSchema,
  z.strictObject({ views: z.array(BrowserPageSchema) }),
  z.strictObject({ url: z.string().url(), visible: z.literal(false) }),
  z.strictObject({
    importedViews: z.array(BrowserImportedViewSchema).min(1).max(8),
  }),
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
  BrowserImportViewsSchema,
  z.strictObject({
    action: z.literal('inspect'),
    url: z.string().min(1).max(8192),
  }),
]);
export type BrowserWorkspaceInput = z.infer<typeof BrowserWorkspaceInputSchema>;
export type BrowserWorkspaceInspect = (
  url: string,
  operationId: string,
  signal?: AbortSignal,
) => Promise<BrowserExecution>;

export const BROWSER_DESCRIPTION =
  'Open a URL, list browser tabs, take screenshots, or reload. Open, screenshot and reload return an image and page details. A tab with visible=false is hidden from the user, including when the app preview is tucked away. You can still take a screenshot of a live hidden tab. Omit viewId only when opening a new tab. In Code mode, new tabs always open in the Code preview. MUST use code_project open_preview to display the project in Code mode. MUST NOT open the project preview in a separate browser tab unless the user explicitly asks for one. To show a URL to the user, offer a show_in_chat action card. You may use browser open for standalone URLs when the user asks to open them or when testing requires a new tab. For visual checks, reuse an existing preview by viewId. If no view exists, use screenshot_url on the ready preview URL. It captures a hidden page without opening a tab. Use browser list, screenshot, and reload to inspect an existing preview. In Design mode, new tabs open in the right pane of the active Space, or in a new Space if none is active. Use placement in Design mode to choose a pane or a new Space. Supports HTTP and HTTPS, including localhost. Does not start a server.';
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
