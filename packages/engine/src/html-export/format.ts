import type { Affine2D } from '../geometry/affine';
import type { RGBA } from '@repo/paint';

/**
 * Custom property behavior CSS sets on a node's `.crystal-body` to recolour
 * that node's topmost solid box fill. Every `.crystal-node` resets it, so it
 * reaches only the node's own paint, never a descendant's.
 */
export const FILL_COLOR_VARIABLE = '--crystal-fill';

/**
 * Custom property behavior CSS sets on a node's `.crystal-body` to recolour a
 * text node's glyphs — its fill colour, every run's colour mark, and the
 * default black. Reset on every `.crystal-node`, like `FILL_COLOR_VARIABLE`.
 */
export const TEXT_COLOR_VARIABLE = '--crystal-text-color';

export function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        char
      ]!,
  );
}

/** A CSS string safe in both a style element and an escaped style attribute. */
export function cssString(value: string): string {
  const escaped = Array.from(value, (char) => {
    const code = char.codePointAt(0)!;
    return code <= 31 || code === 127 || '\\"<>'.includes(char)
      ? `\\${code.toString(16)} `
      : char;
  }).join('');
  return `"${escaped}"`;
}

/** Script-safe JSON: no `</script>` and no line terminators JavaScript rejects. */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Authored CSS made safe as `<style>` element text. `<` is only meaningful in
 * CSS inside a string or a comment, where the `\3c ` escape keeps its value,
 * so no `</style` (or any other tag) can survive.
 */
export function styleText(css: string): string {
  return css.replace(/</g, '\\3c ');
}

export function number(value: number): string {
  if (!Number.isFinite(value))
    throw new Error('HTML export contains non-finite geometry');
  return String(Math.abs(value) < 1e-9 ? 0 : Number(value.toFixed(6)));
}

export function matrixCss(m: Affine2D): string {
  return `matrix(${[m.a, m.b, m.c, m.d, m.tx, m.ty].map(number).join(',')})`;
}

export function colorCss(color: RGBA, opacity = 1): string {
  return `rgba(${number(color.r * 255)},${number(color.g * 255)},${number(color.b * 255)},${number(color.a * opacity)})`;
}

export function inlineImage(source: string): boolean {
  return /^data:image\/(?:png|jpeg|gif|webp|avif|bmp|svg\+xml);base64,[a-z\d+/=]+$/i.test(
    source,
  );
}

export function safeLink(value: string): boolean {
  return (
    !Array.from(value).some(
      (char) => char.codePointAt(0)! <= 32 || char.codePointAt(0) === 127,
    ) && /^(?:https?:\/\/|mailto:|tel:|#)/i.test(value)
  );
}
