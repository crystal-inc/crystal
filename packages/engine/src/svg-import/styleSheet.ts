import { parseDeclarations } from './cssDeclarations';

/**
 * Tiny CSS subset parser for the `<style>` blocks that Inkscape / Illustrator
 * commonly emit inside SVG files (e.g. `.cls-1 { fill:#f00; }`).
 *
 * Supports simple selectors only:
 *   - `.foo`       (class)
 *   - `#foo`       (id)
 *   - `path`       (element type)
 *   - `*`          (universal)
 *   - comma lists  (`.a, .b { ... }`)
 *
 * Selectors that don't fit the above shapes (descendant combinators,
 * attribute selectors, pseudo-classes, …) get surfaced through the
 * `onComplex` callback and their rule is dropped.
 *
 * Specificity is not modelled: matched rules are merged in source order
 * with last-write-wins. Good enough for the icon-export stylesheets that
 * motivate this parser.
 *
 * Known limitation — @-rules:
 *   The regex tokeniser only matches innermost `{…}` blocks (the body
 *   pattern excludes braces), so:
 *     - bare @-rules like `@import url(…);` don't match anything and
 *       silently disappear,
 *     - block @-rules like `@media (…) { .a { fill: red } }` aren't
 *       matched at the outer level (the body contains nested braces),
 *       but the inner simple rule (`.a { … }`) IS matched and applies
 *       unconditionally — the media-query gate is lost.
 *   Neither path goes through `onComplex`. Acceptable for icon SVGs
 *   where @-rules are rare and rarely change geometry; proper @-block
 *   skipping needs a real CSS tokeniser, out of scope here.
 */

export type SimpleSelector =
  | { type: 'class'; name: string }
  | { type: 'id'; name: string }
  | { type: 'element'; name: string }
  | { type: 'universal' };

export interface StyleRule {
  selectors: SimpleSelector[];
  declarations: Record<string, string>;
}

export interface ElementSelectorContext {
  name: string;
  id?: string;
  classes: readonly string[];
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function parseSimpleSelector(raw: string): SimpleSelector | null {
  const s = raw.trim();
  if (!s) return null;
  if (s === '*') return { type: 'universal' };
  if (s.startsWith('.') && /^\.[\w-]+$/.test(s)) return { type: 'class', name: s.slice(1) };
  if (s.startsWith('#') && /^#[\w-]+$/.test(s)) return { type: 'id', name: s.slice(1) };
  if (/^[a-zA-Z][\w-]*$/.test(s)) return { type: 'element', name: s.toLowerCase() };
  return null;
}

/**
 * Parse a CSS text into rules. Skipped selectors invoke `onComplex` with
 * the original selector text so the caller can surface them in the skip
 * report.
 */
export function parseStyleSheet(
  css: string,
  onComplex?: (selector: string) => void,
): StyleRule[] {
  const rules: StyleRule[] = [];
  const text = stripComments(css);
  // TODO(css-at-rules, low priority): replace the regex tokeniser with a
  // brace-depth scanner so block @-rules (`@media`, `@supports`,
  // `@keyframes`, …) skip their entire body instead of leaking inner
  // simple rules. See "Known limitation — @-rules" in the docstring above
  // and the `@-rules with nested blocks leak their inner rules` test.
  // Real-world icon SVGs don't use @-rules; bumping when we ship a real
  // CSS tokeniser is fine.
  const blockRe = /([^{}]+)\{([^{}]*)\}/g;
  for (const match of text.matchAll(blockRe)) {
    const selectorPart = match[1]!.trim();
    const body = match[2]!;
    if (!selectorPart || selectorPart.startsWith('@')) continue;

    const selectors: SimpleSelector[] = [];
    for (const raw of selectorPart.split(',')) {
      const sel = parseSimpleSelector(raw);
      if (sel) selectors.push(sel);
      else onComplex?.(raw.trim());
    }
    if (selectors.length === 0) continue;

    const declarations = parseDeclarations(body);
    if (Object.keys(declarations).length === 0) continue;
    rules.push({ selectors, declarations });
  }
  return rules;
}

function selectorMatches(sel: SimpleSelector, el: ElementSelectorContext): boolean {
  switch (sel.type) {
    case 'universal': return true;
    case 'element':   return sel.name === el.name.toLowerCase();
    case 'id':        return el.id === sel.name;
    case 'class':     return el.classes.includes(sel.name);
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
