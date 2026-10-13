import type { RegisteredFont } from '@repo/renderer';
import type { HtmlFontSource } from '@repo/engine/html-export';

/** Canvas picks the first covering subset; CSS picks the last matching face. */
export function createRegisteredFontSources(
  fonts: readonly Pick<
    RegisteredFont,
    'buffer' | 'unicodeRanges' | 'subsetTag'
  >[],
  encode: (bytes: Uint8Array) => string,
): readonly HtmlFontSource[] {
  const canonical =
    fonts.find((font) => !font.unicodeRanges && font.subsetTag === undefined) ??
    fonts[0];
  const ordered = [
    ...(canonical ? [canonical] : []),
    ...fonts.filter((font) => font.unicodeRanges).reverse(),
  ];
  return ordered.map((font) => ({
    dataUrl: encode(new Uint8Array(font.buffer)),
    unicodeRange: font.unicodeRanges
      ?.map(([start, end]) => `U+${start.toString(16)}-${end.toString(16)}`)
      .join(','),
  }));
}
