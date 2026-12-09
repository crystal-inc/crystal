/**
 * Parse an SVG paint / filter / clip-path attribute that may reference a
 * `<defs>` entry via `url(#id)` or `url('#id')`.
 *
 * Returns the bare id (without `#`) or `null` when the value isn't a url ref.
 *
 * SVG paint attributes can carry a fallback colour after the url ref —
 * `fill="url(#g) red"` means "use the gradient if it resolves, otherwise
 * paint solid red". This parser extracts only the contents of the first
 * `url(...)` pair and discards anything after the closing `)`; the
 * fallback colour is dropped on the floor and not preserved in the
 * engine paint model. When `defs.get(id)` then misses, the consumer
 * sees "no paint" (not the SVG-spec fallback). Acceptable in practice
 * because gradients defined inside the same `<defs>` always resolve;
 * proper fallback support would need a new "missing-ref fallback"
 * channel on the paint model, which no real-world icon SVG needs.
 */
export function parseUrlRef(value: string | undefined): string | null {
  if (!value) return null;
  const v = value.trim();
  if (!v.startsWith('url(')) return null;
  // Take everything between `url(` and the first `)`. If `)` is missing
  // (malformed input), tolerate it and slice to end of string.
  const close = v.indexOf(')', 4);
  const body = close >= 0 ? v.slice(4, close) : v.slice(4);
  return (
    body
      .replace(/^['"]|['"]$/g, '')
      .replace(/^#/, '')
      .trim() || null
  );
}
