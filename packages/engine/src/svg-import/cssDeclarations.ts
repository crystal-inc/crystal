import { parse, generate, walk, type CssNode } from 'css-tree';

/**
 * Extract a flat `prop → value` map from an already-parsed css-tree node
 * (a `DeclarationList` from an inline `style="..."`, or a rule's `Block`).
 *
 * Walks the `Declaration` nodes and serialises each value with
 * `generate`. Declarations with an empty property or value are dropped —
 * css-tree's error recovery already discards a bare `prop` with no colon,
 * and `fill: ;` serialises to an empty value we skip here.
 */
export function extractDeclarations(node: CssNode): Record<string, string> {
  const out: Record<string, string> = {};
  walk(node, {
    visit: 'Declaration',
    enter(decl) {
      const property = decl.property.trim();
      const value = generate(decl.value).trim();
      if (property && value) out[property] = value;
    },
  });
  return out;
}

/**
 * Parse a CSS declaration block (the right-hand side of a `style="..."`
 * attribute) into a flat `prop → value` map.
 *
 * Parsing is delegated to css-tree, a spec-compliant tokeniser, so quoted
 * values, `url(...)` carrying its own `;` (`data:image/png;base64,…`), and
 * functions with internal commas round-trip intact — none of which the old
 * `raw.split(';')` splitter handled. css-tree normalises inter-token
 * whitespace (`rgba(0, 0, 0, .5)` → `rgba(0,0,0,.5)`); the value stays a
 * valid CSS string the resolver's colour/number parsers accept.
 */
export function parseDeclarations(
  raw: string | undefined,
): Record<string, string> {
  if (!raw) return {};
  try {
    return extractDeclarations(parse(raw, { context: 'declarationList' }));
  } catch {
    return {};
  }
}
