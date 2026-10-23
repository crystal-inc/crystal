import type { WorkspaceFontResource } from '@repo/workspace';
import { registerFont, type RegisterFontOptions } from '@repo/renderer';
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
/** Keep every Unicode subset of the selected source face. Variable source weights remain reusable. */
export function findDocumentFonts(
  fonts: readonly WorkspaceFontResource[],
  family: string,
  weight: number,
  italic: boolean,
): readonly WorkspaceFontResource[] {
  const candidates = fonts
    .filter((font) => font.family === family && font.italic === italic)
    .sort((a, b) => Math.abs(a.weight - weight) - Math.abs(b.weight - weight));
  const selected = candidates[0];
  return selected
    ? candidates.filter((font) => font.weight === selected.weight)
    : [];
}
export function findDocumentFont(
  fonts: readonly WorkspaceFontResource[],
  family: string,
  weight: number,
  italic: boolean,
) {
  return findDocumentFonts(fonts, family, weight, italic)[0];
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
