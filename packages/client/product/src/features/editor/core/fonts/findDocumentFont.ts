import type { WorkspaceFontResource } from '@repo/workspace';
import { registerFont, type RegisterFontOptions } from '@repo/renderer';
import { findDocumentFonts } from '@repo/workspace/resources';
/** The facts of one font face that its registration options are built from. */
export interface FontFaceFacts {
  readonly weight: number;
  readonly italic: boolean;
  readonly axes?: Readonly<Record<string, number>>;
  readonly subsetTag?: string;
  readonly unicodeRanges?: readonly (readonly [number, number])[];
  readonly bundled?: boolean;
  readonly isFallback?: boolean;
}

/**
 * The registry options for a stored or captured font face. Stored coverage
 * uses numeric ranges; the browser/registry input uses CSS. An absent fact
 * stays absent, so the result can be spread over other options.
 */
export function fontRegistrationOptions(
  face: FontFaceFacts,
): RegisterFontOptions {
  return {
    weight: face.weight,
    italic: face.italic,
    ...(face.axes === undefined ? {} : { axes: { ...face.axes } }),
    ...(face.subsetTag === undefined ? {} : { subsetTag: face.subsetTag }),
    ...(face.unicodeRanges === undefined
      ? {}
      : {
          unicodeRange: face.unicodeRanges
            .map(([from, to]) => `U+${from.toString(16)}-${to.toString(16)}`)
            .join(', '),
        }),
    ...(face.bundled === undefined ? {} : { bundled: face.bundled }),
    ...(face.isFallback === undefined ? {} : { isFallback: face.isFallback }),
  };
}

/** A document font registered at `weight`, its `wght` axis following that weight. */
export function documentFontRegistrationOptions(
  font: WorkspaceFontResource,
  weight = font.weight,
): RegisterFontOptions {
  return fontRegistrationOptions({
    ...font,
    weight,
    axes:
      weight === font.weight
        ? (font.axes ?? { wght: weight })
        : { ...font.axes, wght: weight },
  });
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
