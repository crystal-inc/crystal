/** The `@embedpdf/fonts-*` release the fallback fonts are fetched from. */
export const PDF_FALLBACK_FONTS_VERSION = '1.0.0';

export type PdfFallbackScript = 'jp' | 'kr' | 'sc' | 'tc' | 'latin';

export interface PdfFallbackFont {
  readonly key: string;
  readonly familyName: string;
  readonly weight: number;
  readonly italic: boolean;
  readonly url: string;
}

const font = (
  script: PdfFallbackScript,
  familyName: string,
  file: string,
  weight: number,
  italic = false,
): PdfFallbackFont => ({
  key: `crystal-pdf-${file.toLowerCase().replace(/\.[a-z]+$/u, '')}`,
  familyName,
  weight,
  italic,
  url: `https://cdn.jsdelivr.net/npm/@embedpdf/fonts-${script}@${PDF_FALLBACK_FONTS_VERSION}/fonts/${file}`,
});

/**
 * Fallback fonts for the scripts the engine's built-in fonts (the standard 14, Hebrew and
 * Arabic) lack: CJK fonts are 9 to 17 MB each, so a script's fonts are fetched only when a
 * shown page has characters no loaded font covers, never shipped. The pinned URLs are
 * immutable, so the HTTP cache serves a reopened preview without a refetch.
 */
export const PDF_FALLBACK_FONTS: Readonly<
  Record<PdfFallbackScript, readonly PdfFallbackFont[]>
> = {
  jp: [
    font('jp', 'Noto Sans JP', 'NotoSansJP-Regular.otf', 400),
    font('jp', 'Noto Sans JP', 'NotoSansJP-Bold.otf', 700),
  ],
  kr: [
    font('kr', 'Noto Sans KR', 'NotoSansKR-Regular.otf', 400),
    font('kr', 'Noto Sans KR', 'NotoSansKR-Bold.otf', 700),
  ],
  sc: [
    font('sc', 'Noto Sans SC', 'NotoSansHans-Regular.otf', 400),
    font('sc', 'Noto Sans SC', 'NotoSansHans-Bold.otf', 700),
  ],
  tc: [
    font('tc', 'Noto Sans TC', 'NotoSansHant-Regular.otf', 400),
    font('tc', 'Noto Sans TC', 'NotoSansHant-Bold.otf', 700),
  ],
  latin: [
    font('latin', 'Noto Sans', 'NotoSans-Regular.ttf', 400),
    font('latin', 'Noto Sans', 'NotoSans-Bold.ttf', 700),
    font('latin', 'Noto Sans', 'NotoSans-Italic.ttf', 400, true),
    font('latin', 'Noto Sans', 'NotoSans-BoldItalic.ttf', 700, true),
  ],
};

const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const HANGUL = /\p{Script=Hangul}/u;
/** Ideographs, Bopomofo, and the CJK punctuation and full-width forms every CJK font has. */
const HAN =
  /[\p{Script=Han}\p{Script=Bopomofo}\u3000-\u303f\uff00-\uffef\u3200-\u33ff]/u;
const LATIN =
  /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Common}]/u;

/**
 * The fallback fonts that may draw `missing` (characters no loaded font covers), most specific
 * first: kana only in Japanese fonts and Hangul only in Korean ones, while every CJK font has the
 * ideographs, Simplified Chinese with the most of them.
 */
export function pdfFallbackScriptsFor(
  missing: readonly string[],
): PdfFallbackScript[] {
  const scripts = new Set<PdfFallbackScript>();
  const has = (pattern: RegExp) => missing.some((text) => pattern.test(text));
  const cjk = has(HAN);
  if (has(KANA)) scripts.add('jp');
  if (has(HANGUL)) scripts.add('kr');
  if (cjk)
    for (const script of ['sc', 'tc', 'jp', 'kr'] as const) scripts.add(script);
  if (missing.some((text) => LATIN.test(text) && !HAN.test(text)))
    scripts.add('latin');
  return [...scripts];
}
