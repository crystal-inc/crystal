import { z } from 'zod/v4';
import { mcpToolDescriptor } from '../toolDescriptor';

/**
 * Bounds of one `export` call. Image bytes are base64'd into the host result,
 * which the relay caps at 16 MiB, so all images of one call stay under 9 MiB.
 * SVG markup is returned as text and is held to its own ceiling.
 */
export const EXPORT_TOOL_LIMITS = {
  maxTargets: 16,
  maxImageBytes: 4 * 1024 * 1024,
  maxTotalImageBytes: 9 * 1024 * 1024,
  maxSvgChars: 512 * 1024,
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
        'Elements to export, each as its own file. They must be on the page the editor shows; call navigate with pageId first otherwise.',
      ),
    pageId: id
      .optional()
      .describe(
        'Export every top-level element of this page instead (at most 16). It must be the page the editor shows.',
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
        '"inline" returns PNG/JPG as images and SVG as markup. "save" hands each file to the user’s save flow (a download on web, a save dialog in the app); the path is not reported back. Defaults to "inline", and to "save" for PDF, which cannot be returned inline.',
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
  delivered: z.enum(['image', 'svg-text', 'saved']),
  /** Features the format could not express faithfully (an angular gradient in SVG, a blur rasterized in PDF, …). */
  approximations: z.number().int().nonnegative(),
});
export type ExportedFile = z.infer<typeof ExportedFileSchema>;
export const ExportResultSchema = z.strictObject({
  files: z.array(ExportedFileSchema),
});
export type ExportResult = z.infer<typeof ExportResultSchema>;

export const EXPORT_DESCRIPTION =
  'Export elements of the open document as PNG, JPG, SVG or PDF with Crystal’s own export. Pass nodeIds, or pageId for every top-level element of the shown page (other pages: navigate first). PNG/JPG come back as images, SVG as markup text; PDF, or any format with destination "save", goes to the user’s download/save flow. Images are limited to 4096×4096 device pixels and 4 MiB each; lower scale or use JPG when an export is refused.';
export const EXPORT_TOOL = mcpToolDescriptor(
  'export',
  EXPORT_DESCRIPTION,
  ExportInputSchema,
  true,
);
