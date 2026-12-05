import { createCdnFontConfig } from '@embedpdf/engines/pdfium';

/** The `@embedpdf/fonts-*` release that the installed PDF engine was built against. */
export const PDF_FALLBACK_FONTS_VERSION = '1.0.0';

/**
 * PDF fallback fonts (CJK, Arabic, Hebrew, Latin) are about 150 MB, so they are
 * fetched from the CDN only when a previewed PDF needs one, never shipped. The
 * pinned URLs are immutable, so the HTTP cache serves a reopened preview without
 * a refetch.
 */
export const PDF_FALLBACK_FONTS = createCdnFontConfig(
  PDF_FALLBACK_FONTS_VERSION,
);
