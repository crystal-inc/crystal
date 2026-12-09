/**
 * XML escaping for the two SVG output contexts. Attribute values escape the
 * quote characters (both, so the emitter can pick either delimiter); text
 * content escapes only the markup-significant `&`/`<`/`>`. `&` goes first so an
 * already-escaped entity isn't double-escaped incorrectly.
 */

export function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function escapeXmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
