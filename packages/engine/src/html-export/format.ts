import type { Affine2D } from '../geometry/affine';
import type { RGBA } from '@repo/paint';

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
