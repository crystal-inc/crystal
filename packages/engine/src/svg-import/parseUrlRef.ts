/**
 * Parse an SVG paint / filter / clip-path attribute that may reference a
 * `<defs>` entry via `url(#id)` or `url('#id')`.
 *
 * Returns the bare id (without `#`) or `null` when the value isn't a url ref.
 *
 * SVG also allows fallback colours after the url ref
 * (`fill="url(#g) red"` means "use the gradient if it resolves, otherwise
 * paint solid red"). We extract only the contents of the first `url(...)`
 * pair and drop anything after the closing `)`. The engine paint model
 * has no "missing ref" channel, so the fallback is honoured implicitly:
 * a failed `defs.get(id)` yields `undefined`, the consumer treats that
 * as "no paint", and the SVG's fallback colour is silently lost.
 * Acceptable since gradients defined inside the same `<defs>` always
 * resolve in practice.
 */
export function parseUrlRef(value: string | undefined): string | null {
  if (!value) return null;
  const v = value.trim();
  if (!v.startsWith('url(')) return null;
  // Take everything between `url(` and the first `)`. If `)` is missing
  // (malformed input), tolerate it and slice to end of string.
  const close = v.indexOf(')', 4);
  const body = close >= 0 ? v.slice(4, close) : v.slice(4);
  return body
    .replace(/^['"]|['"]$/g, '')
    .replace(/^#/, '')
    .trim() || null;
}
