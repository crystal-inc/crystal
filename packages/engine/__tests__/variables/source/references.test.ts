import { describe, it, expect } from 'vitest';
import {
  findReferences,
  containsReference,
  asPureReference,
  replaceReference,
  substituteReferences,
} from '../../../src/variables/source/references';

describe('findReferences', () => {
  it.each([
    // Brace syntax
    ['{a}', ['a']],
    ['{a.b.c}', ['a.b.c']],
    ['{a} + $b', ['a', 'b']],
    ['rgba({color}, 0.5)', ['color']],
    ['mix({a}, {b}, 0.5)', ['a', 'b']],
    // Dollar syntax
    ['$a', ['a']],
    ['$a.b.c + $d_e', ['a.b.c', 'd_e']],
    // Back-to-back references
    ['{a}{b}', ['a', 'b']],
    // No references
    ['plain text', []],
    ['', []],
    ['123', []],
    ['rgba(255, 0, 0, 0.5)', []],
    // Whitespace inside braces — the regex captures everything between {}, so
    // whitespace is trimmed by findReferences (via .trim() on the captured group).
    ['{ a.b.c }', ['a.b.c']],
    // Mixed syntaxes
    ['{a.b} + $c.d', ['a.b', 'c.d']],
    // Dollar-prefixed with underscores and hyphens in segment names
    ['$a-b.c_d', ['a-b.c_d']],
    // Multiple brace refs
    ['{brand.color} + {brand.size}', ['brand.color', 'brand.size']],
    // Embedded in longer expression
    ['calc({spacing.base} * 2 + {spacing.lg})', ['spacing.base', 'spacing.lg']],
  ])('findReferences(%j) → %j', (source, expected) => {
    expect(findReferences(source)).toEqual(expected);
  });
});

describe('containsReference', () => {
  it.each([
    ['{a}', true],
    ['$a', true],
    ['{a} + $b', true],
    ['rgba({color}, 0.5)', true],
    ['plain text', false],
    ['', false],
    ['123', false],
    ['{a}{b}', true],
    ['$a.b.c', true],
  ])('containsReference(%j) → %s', (source, expected) => {
    expect(containsReference(source)).toBe(expected);
  });
});

describe('asPureReference', () => {
  it.each([
    // Valid pure references — brace syntax
    ['{a}', 'a'],
    ['{a.b}', 'a.b'],
    ['{a.b.c}', 'a.b.c'],
    // Valid pure references — dollar syntax
    ['$a', 'a'],
    ['$a.b', 'a.b'],
    ['$a.b.c', 'a.b.c'],
    // Whitespace tolerance — trims before checking
    ['  {a}  ', 'a'],
    ['  $a  ', 'a'],
    ['  {a.b}  ', 'a.b'],
    // NOT pure — additional content
    ['{a} + 1', null],
    ['{a}{b}', null],
    ['rgba({color}, 0.5)', null],
    ['$a + 1', null],
    // NOT pure — empty / plain
    ['plain', null],
    ['', null],
    ['  ', null],
  ])('asPureReference(%j) → %j', (source, expected) => {
    expect(asPureReference(source)).toBe(expected);
  });
});

describe('replaceReference', () => {
  it.each([
    // Brace syntax replacement
    ['{a.b}', 'a.b', 'x.y', '{x.y}'],
    // Dollar syntax replacement
    ['$a.b', 'a.b', 'x.y', '$x.y'],
    // Both syntaxes in one string — each replaced individually, syntax preserved
    ['{a.b} + $a.b', 'a.b', 'x.y', '{x.y} + $x.y'],
    // No match — returns original
    ['{not.match}', 'a.b', 'x.y', '{not.match}'],
    ['$not.match', 'a.b', 'x.y', '$not.match'],
    // Match inside expression
    ['rgba({color}, 0.5)', 'color', 'tone', 'rgba({tone}, 0.5)'],
    // No references at all
    ['plain text', 'a', 'b', 'plain text'],
    // Empty string
    ['', 'a', 'b', ''],
    // Replace only matching path, not a substring of a longer path
    ['{colors.primary}', 'primary', 'accent', '{colors.primary}'],
    ['{primary}', 'primary', 'accent', '{accent}'],
    // Multiple occurrences of the same path (both brace)
    ['{a} * {a}', 'a', 'b', '{b} * {b}'],
    // Replace in a complex expression
    ['mix({a.b}, {c.d}, 0.5)', 'a.b', 'x.y', 'mix({x.y}, {c.d}, 0.5)'],
    // Dollar path with dots
    ['$a.b * 2', 'a.b', 'x.y', '$x.y * 2'],
    // Path with underscore and hyphen characters
    ['$a_b-c', 'a_b-c', 'x_y-z', '$x_y-z'],
    // Rename one of several references in string
    ['{alpha} + {beta}', 'alpha', 'gamma', '{gamma} + {beta}'],
    // Mixed brace and dollar for different paths — only matching replaced
    ['{a.b} + $c.d', 'a.b', 'x.y', '{x.y} + $c.d'],
  ])('replaceReference(%j, %j, %j) → %j', (source, oldPath, newPath, expected) => {
    expect(replaceReference(source, oldPath, newPath)).toBe(expected);
  });
});

describe('substituteReferences', () => {
  it('substitutes braced references with the callback result', () => {
    const out = substituteReferences('{a} + {b}', (path) => path.toUpperCase());
    expect(out).toBe('A + B');
  });

  it('substitutes dollar references too', () => {
    const out = substituteReferences('$a + $b.c', (path) => path.toUpperCase());
    expect(out).toBe('A + B.C');
  });

  it('substitutes mixed forms in one pass', () => {
    const out = substituteReferences('{x} + $y', (path) => 'V');
    expect(out).toBe('V + V');
  });

  it('preserves non-reference text', () => {
    const out = substituteReferences('rgba({c}, 0.5)', () => 'COLOR');
    expect(out).toBe('rgba(COLOR, 0.5)');
  });

  it('passes the bare path (no braces, no dollar) to the callback', () => {
    const seen: string[] = [];
    substituteReferences('{a.b} + $c.d', (p) => { seen.push(p); return ''; });
    expect(seen).toEqual(['a.b', 'c.d']);
  });

  it('handles whitespace inside braces by trimming the path', () => {
    const seen: string[] = [];
    substituteReferences('{ x.y }', (p) => { seen.push(p); return ''; });
    expect(seen).toEqual(['x.y']);
  });
});

