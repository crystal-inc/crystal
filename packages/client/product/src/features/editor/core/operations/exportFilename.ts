import type { ExportSetting } from '@repo/engine/nodes';

/** `${name}${suffix}${@Nx if scale>1}.${format}`, name sanitized for a filename
 *  (matches common design-tool naming). The `@Nx` tag is RASTER-only — svg and pdf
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
  const extension = `.${setting.format}`;
  let stem = Array.from(
    `${name || 'export'}${setting.suffix}${scaleTag}`,
    (char) => {
      const code = char.codePointAt(0)!;
      return code <= 0x1f ||
        (code >= 0x7f && code <= 0x9f) ||
        /[\\/:*?"<>|]/.test(char)
        ? '-'
        : char;
    },
  )
    .join('')
    .replace(/\.{2,}/g, '-')
    .replace(/[. ]+$/g, '')
    .trim();
  if (!stem || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem))
    stem = 'export';
  const maxStemBytes = 128 - new TextEncoder().encode(extension).length;
  let boundedStem = '';
  for (const char of stem) {
    if (new TextEncoder().encode(boundedStem + char).length > maxStemBytes)
      break;
    boundedStem += char;
  }
  stem = boundedStem.replace(/[. ]+$/g, '') || 'export';
  return `${stem}${extension}`;
}
