import { describe, it, expect, vi } from 'vitest';
import { parseStyleSheet, matchDeclarations, classesOf } from '../../src/svg-import/styleSheet';

describe('parseStyleSheet', () => {
  it('parses a single class rule', () => {
    const rules = parseStyleSheet('.a { fill: red; stroke: blue; }');
    expect(rules).toHaveLength(1);
    expect(rules[0]!.selectors).toEqual([{ type: 'class', name: 'a' }]);
    expect(rules[0]!.declarations).toEqual({ fill: 'red', stroke: 'blue' });
  });

  it('parses element, id, universal selectors', () => {
    const rules = parseStyleSheet('path { fill:red; } #ring { stroke:blue; } * { opacity:0.5; }');
    expect(rules[0]!.selectors).toEqual([{ type: 'element', name: 'path' }]);
    expect(rules[1]!.selectors).toEqual([{ type: 'id', name: 'ring' }]);
    expect(rules[2]!.selectors).toEqual([{ type: 'universal' }]);
  });

  it('expands comma-separated selector lists', () => {
    const rules = parseStyleSheet('.a, .b, path { fill: red; }');
    expect(rules).toHaveLength(1);
    expect(rules[0]!.selectors).toEqual([
      { type: 'class', name: 'a' },
      { type: 'class', name: 'b' },
      { type: 'element', name: 'path' },
    ]);
  });

  it('strips CSS comments', () => {
    const rules = parseStyleSheet('/* leading */ .a { /* inside */ fill: red; } /* trailing */');
    expect(rules).toHaveLength(1);
    expect(rules[0]!.declarations).toEqual({ fill: 'red' });
  });

  it('lower-cases element selector names', () => {
    const rules = parseStyleSheet('PATH { fill: red; }');
    expect(rules[0]!.selectors).toEqual([{ type: 'element', name: 'path' }]);
  });

  it('reports complex selectors via onComplex and drops the rule', () => {
    const onComplex = vi.fn();
    const rules = parseStyleSheet('.a > .b { fill: red; }', onComplex);
    expect(onComplex).toHaveBeenCalledWith('.a > .b');
    expect(rules).toHaveLength(0);
  });

  it('does NOT leak rules nested in an @media block (only top-level rules apply)', () => {
    // css-tree keeps a rule nested in `@media (…) { .a { … } }` inside the
    // Atrule's block, so it never reaches the top-level walk — the media gate
    // the old regex tokeniser leaked is now honoured. The top-level `.a` wins
    // (`fill: red`) and the @media-nested `.a { fill: blue }` is dropped.
    const rules = parseStyleSheet(
      '.a { fill: red; } @media (min-width: 100px) { .a { fill: blue; } }',
    );
    const merged = matchDeclarations(rules, { name: 'path', classes: ['a'] });
    expect(merged.fill).toBe('red');
    expect(rules.map((r) => r.declarations)).not.toContainEqual({ fill: 'blue' });
  });

  it('skips bare @-rules (@import) without emitting a rule', () => {
    const rules = parseStyleSheet('@import url(theme.css); .a { fill: red; }');
    expect(rules).toHaveLength(1);
    expect(rules[0]!.selectors).toEqual([{ type: 'class', name: 'a' }]);
  });

  it('drops rules with empty declaration body', () => {
    const rules = parseStyleSheet('.a {} .b { fill: red; }');
    expect(rules).toHaveLength(1);
    expect(rules[0]!.selectors).toEqual([{ type: 'class', name: 'b' }]);
  });
});

describe('matchDeclarations', () => {
  const rules = parseStyleSheet(`
    * { opacity: 0.5; }
    path { fill: red; }
    .accent { fill: blue; }
    #ring { stroke: green; }
    .accent { stroke-width: 3; }
  `);

  it('applies universal selectors to anything', () => {
    const m = matchDeclarations(rules, { name: 'rect', classes: [] });
    expect(m).toMatchObject({ opacity: '0.5' });
  });

  it('matches by element name', () => {
    const m = matchDeclarations(rules, { name: 'path', classes: [] });
    expect(m).toMatchObject({ fill: 'red' });
  });

  it('matches by class', () => {
    const m = matchDeclarations(rules, { name: 'path', classes: ['accent'] });
    // class .accent overrides element-rule fill because class rule comes later
    expect(m.fill).toBe('blue');
    expect(m['stroke-width']).toBe('3');
  });

  it('matches by id', () => {
    const m = matchDeclarations(rules, { name: 'path', id: 'ring', classes: [] });
    expect(m.stroke).toBe('green');
  });

  it('returns empty bag when no rule matches', () => {
    expect(matchDeclarations([], { name: 'path', classes: [] })).toEqual({});
  });

  it('last matching rule wins (source order)', () => {
    const r = parseStyleSheet('.a { fill: red; } .a { fill: blue; }');
    const m = matchDeclarations(r, { name: 'path', classes: ['a'] });
    expect(m.fill).toBe('blue');
  });
});

describe('classesOf', () => {
  it('splits on whitespace', () => {
    expect(classesOf('a b  c')).toEqual(['a', 'b', 'c']);
  });

  it('returns empty for missing class attr', () => {
    expect(classesOf(undefined)).toEqual([]);
    expect(classesOf('')).toEqual([]);
    expect(classesOf('   ')).toEqual([]);
  });
});
