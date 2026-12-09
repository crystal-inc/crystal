import { parse, generate, type CssNode, type Selector } from 'css-tree';
import { extractDeclarations } from './cssDeclarations';

/**
 * Small CSS-subset reader for the `<style>` blocks that Inkscape / Illustrator
 * commonly emit inside SVG files (e.g. `.cls-1 { fill:#f00; }`).
 *
 * css-tree does the PARSING (tokenising, comment stripping, selector lists,
 * @-rule structure); the selector → element MATCHING below is ours. We only
 * represent simple selectors:
 *   - `.foo`       (class)
 *   - `#foo`       (id)
 *   - `path`       (element type)
 *   - `*`          (universal)
 *   - comma lists  (`.a, .b { ... }`)
 *
 * A selector css-tree parses but our matcher can't represent (descendant
 * combinators, compound `.a.b`, attribute selectors, pseudo-classes, …) is
 * surfaced through the `onComplex` callback and its selector dropped.
 *
 * Specificity is not modelled: matched rules are merged in source order
 * with last-write-wins. Good enough for the icon-export stylesheets that
 * motivate this reader.
 *
 * @-rules are handled structurally: only TOP-LEVEL `Rule` nodes apply. A rule
 * nested inside an `@media` / `@supports` block stays in that at-rule's block
 * and never reaches the walk, so the media/supports gate is honoured (the old
 * regex tokeniser leaked those inner rules). Bare @-rules (`@import`, …) are
 * at-rules too and are simply skipped.
 */

type SimpleSelector =
  | { type: 'class'; name: string }
  | { type: 'id'; name: string }
  | { type: 'element'; name: string }
  | { type: 'universal' };

export interface StyleRule {
  selectors: SimpleSelector[];
  declarations: Record<string, string>;
}

interface ElementSelectorContext {
  name: string;
  id?: string;
  classes: readonly string[];
}

/** The exact source text of a node, preferring its parse location so the
 * skip report echoes what the author wrote (spaces and all). */
function nodeText(css: string, node: CssNode): string {
  if (node.loc)
    return css.slice(node.loc.start.offset, node.loc.end.offset).trim();
  return generate(node).trim();
}

/**
 * Map ONE css-tree `Selector` to a `SimpleSelector` our matcher represents,
 * or `null` when it's a shape we don't model — a compound (`.a.b`), a
 * combinator / descendant (`.a > .b`), or an attribute / pseudo selector.
 * "Simple" means exactly one selector part of a supported kind.
 */
function toSimpleSelector(selector: Selector): SimpleSelector | null {
  const parts = selector.children.toArray();
  if (parts.length !== 1) return null;
  const part = parts[0]!;
  switch (part.type) {
    case 'ClassSelector':
      return { type: 'class', name: part.name };
    case 'IdSelector':
      return { type: 'id', name: part.name };
    case 'TypeSelector':
      return part.name === '*'
        ? { type: 'universal' }
        : { type: 'element', name: part.name.toLowerCase() };
    default:
      return null;
  }
}

/**
 * Parse CSS text into rules. Selectors we can't represent invoke `onComplex`
 * with their original text so the caller can surface them in the skip report.
 */
export function parseStyleSheet(
  css: string,
  onComplex?: (selector: string) => void,
): StyleRule[] {
  const rules: StyleRule[] = [];
  let ast: CssNode;
  try {
    ast = parse(css, { context: 'stylesheet', positions: true });
  } catch {
    return rules;
  }
  if (ast.type !== 'StyleSheet') return rules;

  // ONLY top-level Rule nodes apply. Rules nested in an @media / @supports
  // block live in that Atrule's block and are never visited here — that is
  // the media gate the old regex tokeniser leaked. Bare @-rules (@import, …)
  // are Atrule nodes too and fall through this filter.
  for (const node of ast.children.toArray()) {
    if (node.type !== 'Rule') continue;
    if (node.prelude.type !== 'SelectorList') {
      // css-tree couldn't parse the prelude into a selector list — never
      // silent: report it as complex and drop the rule.
      onComplex?.(nodeText(css, node.prelude));
      continue;
    }

    const selectors: SimpleSelector[] = [];
    for (const sel of node.prelude.children.toArray()) {
      if (sel.type !== 'Selector') continue;
      const simple = toSimpleSelector(sel);
      if (simple) selectors.push(simple);
      else onComplex?.(nodeText(css, sel));
    }
    if (selectors.length === 0) continue;

    const declarations = extractDeclarations(node.block);
    if (Object.keys(declarations).length === 0) continue;
    rules.push({ selectors, declarations });
  }
  return rules;
}

function selectorMatches(
  sel: SimpleSelector,
  el: ElementSelectorContext,
): boolean {
  switch (sel.type) {
    case 'universal':
      return true;
    case 'element':
      return sel.name === el.name.toLowerCase();
    case 'id':
      return el.id === sel.name;
    case 'class':
      return el.classes.includes(sel.name);
  }
}

/**
 * Compute the merged declaration bag for an element from a parsed stylesheet.
 * Rules that match are folded in source order; later rules override earlier.
 */
export function matchDeclarations(
  rules: readonly StyleRule[],
  el: ElementSelectorContext,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rule of rules) {
    if (!rule.selectors.some((sel) => selectorMatches(sel, el))) continue;
    Object.assign(out, rule.declarations);
  }
  return out;
}

export function classesOf(classAttr: string | undefined): string[] {
  if (!classAttr) return [];
  return classAttr.trim().split(/\s+/).filter(Boolean);
}
