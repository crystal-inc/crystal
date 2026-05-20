/**
 * Parse an SVG paint / filter / clip-path attribute that may reference a
 * `<defs>` entry via `url(#id)` or `url('#id')`.
 *
 * Returns the bare id (without `#`) or `null` when the value isn't a url ref.
 *
 * SVG also allows fallback colours (`fill="url(#g) red"`) — we ignore the
 * fallback because the engine paint model doesn't have a "missing ref"
 * channel; the gradient lookup already returns `undefined` for misses.
 */
export function parseUrlRef(value: string | undefined): string | null {
  if (!value) return null;
  const v = value.trim();
  if (!v.startsWith('url(')) return null;
  // Strip `url(` prefix and trailing `)`, plus optional `#`, ' / " quote chars.
  return v
    .slice(4, v.endsWith(')') ? v.length - 1 : v.length)
    .replace(/^['"]|['"]$/g, '')
    .replace(/^#/, '')
    .trim() || null;
}
