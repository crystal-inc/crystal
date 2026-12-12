import type { ExportSetting } from '@repo/engine/nodes';
import { safeFileName } from '@/shared/utils/safeFileName';

/** `${name}${suffix}${@Nx if scale>1}.${format}`, name sanitized for a filename
 *  (matches common design-tool naming). The `@Nx` tag is RASTER-only: svg and pdf
 *  are resolution-independent, so a scale never enters their filename. */
export function exportFilename(
  name: string,
  setting: {
    format: ExportSetting['format'] | 'html' | 'mp4';
    scale: number;
    suffix: string;
  },
): string {
  const isRaster = setting.format === 'png' || setting.format === 'jpg';
  const scaleTag = isRaster && setting.scale > 1 ? `@${setting.scale}x` : '';
  return safeFileName(
    `${name || 'export'}${setting.suffix}${scaleTag}`,
    `.${setting.format}`,
    'export',
  );
}
