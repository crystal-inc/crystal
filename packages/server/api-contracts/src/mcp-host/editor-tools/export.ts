import { z } from 'zod/v4';
import { mcpToolDescriptor } from '../toolDescriptor';

/**
 * Bounds of one `export` call. Every file's bytes are base64'd (4/3) into the host result,
 * which the relay caps at `MCP_HOST_MAX_BODY_BYTES` (16 MiB): all files of one call stay
 * under 11 MiB, leaving room for the JSON around them. A PNG/JPG is also shown to the model
 * as an image, which model APIs hold to about 5 MB, so each is under 4 MiB; an SVG or PDF is
 * only kept as a file and has no bound of its own.
 */
export const EXPORT_TOOL_LIMITS = {
  maxTargets: 16,
  maxImageBytes: 4 * 1024 * 1024,
  maxTotalBytes: 11 * 1024 * 1024,
} as const;

const id = z.string().min(1).max(256);
export const ExportFormatSchema = z.enum(['png', 'jpg', 'svg', 'pdf']);
export type ExportFormat = z.infer<typeof ExportFormatSchema>;

export const ExportInputSchema = z
  .strictObject({
    nodeIds: z
      .array(id)
      .min(1)
      .max(EXPORT_TOOL_LIMITS.maxTargets)
      .optional()
      .describe(
        'Elements to export, each as its own file, from any page of the document.',
      ),
    pageId: id
      .optional()
      .describe(
        'Export every top-level element of this page instead (at most 16).',
      ),
    format: ExportFormatSchema,
    scale: z
      .number()
      .min(0.01)
      .max(4)
      .optional()
      .describe(
        'Raster/PDF scale. Defaults to 1. Lower it when an image is over the size limit.',
      ),
    contentsOnly: z
      .boolean()
      .optional()
      .describe(
        'Export only the element itself (default true) rather than everything overlapping its bounds.',
      ),
    destination: z
      .enum(['inline', 'save'])
      .optional()
      .describe(
        '"inline" (default) returns every file: its path and a resource link, and PNG/JPG also as an image you can see. "save" hands each file to the user’s save flow (a download on web, a save dialog in the app) and waits for it; the path is not reported back.',
      ),
  })
  .refine(
    (input) => (input.nodeIds === undefined) !== (input.pageId === undefined),
    {
      message: 'Pass exactly one of nodeIds or pageId.',
    },
  );
export type ExportInput = z.infer<typeof ExportInputSchema>;

export const ExportedFileSchema = z.strictObject({
  nodeId: z.string(),
  name: z.string(),
  filename: z.string(),
  format: ExportFormatSchema,
  byteLength: z.number().int().nonnegative(),
  delivered: z.enum(['image', 'file', 'saved']),
  /** Features the format could not express faithfully (an angular gradient in SVG, a blur rasterized in PDF, …). */
  approximations: z.number().int().nonnegative(),
  /** Elements the file leaves out because they could not be drawn, each with why. Absent when none. */
  omitted: z
    .array(
      z.strictObject({
        nodeId: z.string(),
        reason: z.string(),
      }),
    )
    .optional(),
});
export type ExportedFile = z.infer<typeof ExportedFileSchema>;
export const ExportResultSchema = z.strictObject({
  files: z.array(ExportedFileSchema),
});
export type ExportResult = z.infer<typeof ExportResultSchema>;

export const EXPORT_DESCRIPTION =
  'Export elements of the open document as PNG, JPG, SVG or PDF with Crystal’s own export. Pass nodeIds from any page, or pageId for every top-level element of a page. Exporting never changes what the user sees. Every format comes back the same way, as a file (its path and a resource link); PNG/JPG also as an image you can see. destination "save" hands the files to the user’s save flow instead. One call returns up to 11 MiB of files, a PNG/JPG at most 4 MiB and 4096×4096 device pixels; lower scale or use JPG when an export is refused.';
export const EXPORT_TOOL = mcpToolDescriptor(
  'export',
  EXPORT_DESCRIPTION,
  ExportInputSchema,
  true,
);
