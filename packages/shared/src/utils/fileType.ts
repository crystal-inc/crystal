/**
 * Browser-side file-type predicates — wraps the inconsistencies of
 * `File.type` (sometimes empty, sometimes wrong) and `File.name` extension
 * sniffing behind named helpers so callers don't reinvent the same
 * MIME-string checks every time.
 *
 * Intentionally not a library dependency: the `file-type` package reads
 * magic bytes (useful only for misnamed files) at the cost of ~250KB and
 * a buffer read. We trust the browser-supplied MIME + name; if that ever
 * stops being enough, magic-bytes detection can plug in here without
 * touching callsites.
 */

export const SVG_MIME = 'image/svg+xml';

/** `image/svg+xml` MIME or a `.svg` filename. */
export function isSvgFile(file: File): boolean {
  return file.type === SVG_MIME || file.name.toLowerCase().endsWith('.svg');
}

/** `image/*` MIME — for cases where you only have the MIME string (e.g. `DataTransferItem.type`). */
export function isImageMime(mime: string | undefined | null): boolean {
  return typeof mime === 'string' && mime.startsWith('image/');
}

/** Any `image/*` MIME — includes SVG. */
export function isImageFile(file: File): boolean {
  return isImageMime(file.type);
}

/** Image but not SVG — picks the raster-image pipeline branch. */
export function isRasterImageFile(file: File): boolean {
  return isImageFile(file) && !isSvgFile(file);
}

/**
 * Inline SVG markup pasted as text. Tolerates the prolog the real world
 * actually emits — BOM, leading whitespace, optional XML declaration
 * (`<?xml …?>`), optional DOCTYPE — and then expects `<svg` followed by
 * whitespace, `>`, or `/` (so `<svgfoo>` doesn't match).
 *
 * The shape of the regex matches what editors save: e.g. Inkscape /
 * Illustrator SVG files start with `<?xml version="1.0" …?>\n<svg …>`,
 * which the previous naive `text.trimStart().startsWith('<svg')` rejected.
 */
const SVG_PROLOG_RE = /^[\s\uFEFF]*(?:<\?xml[^?]*\?>\s*)?(?:<!DOCTYPE[^>]*>\s*)?<svg[\s>/]/;

export function looksLikeSvgMarkup(text: string): boolean {
  return SVG_PROLOG_RE.test(text);
}
