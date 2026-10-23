import type { WorkspaceFontResource } from '@repo/workspace';
import { registerFont, type RegisterFontOptions } from '@repo/renderer';
import { findDocumentFonts } from '@repo/workspace/resources';
/** Stored coverage uses numeric ranges; the browser/registry input uses CSS. */
export function documentFontRegistrationOptions(
  font: WorkspaceFontResource,
  weight = font.weight,
): RegisterFontOptions {
  return {
    weight,
    italic: font.italic,
    axes:
      weight === font.weight
        ? (font.axes ?? { wght: weight })
        : { ...font.axes, wght: weight },
    ...(font.subsetTag === undefined ? {} : { subsetTag: font.subsetTag }),
    ...(font.unicodeRanges === undefined
      ? {}
      : {
          unicodeRange: font.unicodeRanges
            .map(([from, to]) => `U+${from.toString(16)}-${to.toString(16)}`)
            .join(', '),
        }),
    ...(font.bundled === undefined ? {} : { bundled: font.bundled }),
    ...(font.isFallback === undefined ? {} : { isFallback: font.isFallback }),
  };
}
export async function registerDocumentFonts(
  fonts: readonly WorkspaceFontResource[],
  family: string,
  weight: number,
  italic: boolean,
): Promise<void> {
  await Promise.all(
    findDocumentFonts(fonts, family, weight, italic).map((font) =>
      registerFont(
        family,
        font.bytes.slice().buffer,
        documentFontRegistrationOptions(font, weight),
      ),
    ),
  );
}
