/**
 * Parse a CSS declaration block (the right-hand side of a `style="..."`
 * attribute or the body of a CSS rule) into a flat `prop → value` map.
 *
 * Quotes and parentheses aren't tracked — every SVG declaration we see in
 * the wild is a simple `prop: value;` list with no quoted semicolons and
 * no nested `;` inside `url(...)` / `calc(...)`. If that ever changes we
 * can swap in a real tokenizer here.
 */
export function parseDeclarations(raw: string | undefined): Record<string, string> {
  if (!raw) return {};
  const out: Record<string, string> = {};
  for (const pair of raw.split(';')) {
    const idx = pair.indexOf(':');
    if (idx < 0) continue;
    const k = pair.slice(0, idx).trim();
    const v = pair.slice(idx + 1).trim();
    if (k && v) out[k] = v;
  }
  return out;
}
