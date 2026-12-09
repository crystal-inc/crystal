import { describe, it, expect, vi } from 'vitest';
import {
  parseStyleSheet,
  matchDeclarations,
  classesOf,
} from '../../src/svg-import/styleSheet';

describe('parseStyleSheet', () => {
  it('emits every supported top-level selector and omits comments and empty rules', () => {
    const rules = parseStyleSheet(`
      /* leading */ .a { /* inside */ fill: red; stroke: blue; } /* trailing */
      .empty {}
      PATH { fill: red; }
      #ring { stroke: blue; }
      * { opacity: 0.5; }
      .a, .b, path { fill: red; }
    `);
    expect(rules).toEqual([
      {
        selectors: [{ type: 'class', name: 'a' }],
        declarations: { fill: 'red', stroke: 'blue' },
      },
      {
        selectors: [{ type: 'element', name: 'path' }],
        declarations: { fill: 'red' },
      },
      {
        selectors: [{ type: 'id', name: 'ring' }],
        declarations: { stroke: 'blue' },
      },
      { selectors: [{ type: 'universal' }], declarations: { opacity: '0.5' } },
      {
        selectors: [
          { type: 'class', name: 'a' },
          { type: 'class', name: 'b' },
          { type: 'element', name: 'path' },
        ],
        declarations: { fill: 'red' },
      },
    ]);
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
    expect(rules.map((r) => r.declarations)).not.toContainEqual({
      fill: 'blue',
    });
  });

  it('skips bare @-rules (@import) without emitting a rule', () => {
    const rules = parseStyleSheet('@import url(theme.css); .a { fill: red; }');
    expect(rules).toHaveLength(1);
    expect(rules[0]!.selectors).toEqual([{ type: 'class', name: 'a' }]);
  });
});

describe('matchDeclarations', () => {
  it('applies matching rules only, taking the last declaration for a shared property', () => {
    const rules = parseStyleSheet(`
      * { opacity: 0.5; }
      path { fill: red; }
      .accent { fill: red; }
      .accent { fill: blue; }
      #ring { stroke: green; }
      .accent { stroke-width: 3; }
    `);
    expect([
      matchDeclarations(rules, { name: 'rect', classes: [] }),
      matchDeclarations(rules, { name: 'path', classes: [] }),
      matchDeclarations(rules, { name: 'path', classes: ['accent'] }),
      matchDeclarations(rules, { name: 'path', id: 'ring', classes: [] }),
      matchDeclarations([], { name: 'path', classes: [] }),
    ]).toEqual([
      { opacity: '0.5' },
      { opacity: '0.5', fill: 'red' },
      { opacity: '0.5', fill: 'blue', 'stroke-width': '3' },
      { opacity: '0.5', fill: 'red', stroke: 'green' },
      {},
    ]);
  });
});

describe('classesOf', () => {
  it('splits nonempty values on whitespace and gives blank attributes no classes', () => {
    expect(['a b  c', undefined, '', '   '].map(classesOf)).toEqual([
      ['a', 'b', 'c'],
      [],
      [],
      [],
    ]);
  });
});
