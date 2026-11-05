import { containsReference } from '@repo/engine/tokens';
import { cssToRgba, rgbaToHex8 } from '@repo/paint';

/**
 * Parse authored token colour text. RGB-only hex edits retain the source's
 * separately authored alpha; explicit alpha and references replace the source.
 */
export function parseColorSource(
  input: string,
  previousSource: string,
): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = input.trim();
  if (containsReference(trimmed)) return { ok: true, value: trimmed };
  const rgba = cssToRgba(trimmed);
  if (rgba) {
    const rgbOnly = /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(trimmed);
    const alpha = cssToRgba(previousSource)?.a;
    return {
      ok: true,
      value: rgbaToHex8(
        rgbOnly && alpha !== undefined ? { ...rgba, a: alpha } : rgba,
      ),
    };
  }
  return { ok: false, error: 'Not a colour or a {token} reference' };
}
