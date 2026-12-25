import { describe, expect, it } from 'vitest';
import { check } from '../src/check';
import { scanLiterals } from '../src/literals';
import type { Contract } from '../src/contract';
import { applyEdits, planDesignToCode, reagree } from '../src/sync';
import { linkedPlan } from './_linked';

const theme = 'src/theme.ts';
const raw = (r: string) => (l: { raw: string }) => l.raw === r;

describe('planDesignToCode: what a constant decides', () => {
  const shared = (attr: string) =>
    linkedPlan({
      sources: new Map([[theme, 'export const space = 16;\n']]),
      bindings: [
        { node: 'card', attr: 'radius', file: theme, literal: raw('16') },
        { node: 'row', attr, file: theme, literal: raw('16') },
      ],
      shows: { card: { radius: 16 }, row: { w: 300 } },
      design: { card: { radius: 24 } },
    }).plan;

  it.each(['gap', 'padding.top'])(
    'asks an agent when the constant also decides a %s the check does not compare',
    (attr) => {
      const plan = shared(attr);
      expect(plan.edits).toEqual([]);
      expect(plan.agent).toHaveLength(1);
      expect(plan.agent[0]?.why).toContain(`row.${attr}`);
    },
  );

  it('keeps a token constant that a layer let go of in the design', () => {
    const plan = linkedPlan({
      sources: new Map([[theme, `export const accent = '#5b3df5';\n`]]),
      bindings: ['button', 'badge'].map((node) => ({
        node,
        attr: 'fill',
        file: theme,
        literal: raw('#5b3df5'),
        token: 'color.accent',
      })),
      shows: { button: { fill: '#5b3df5' }, badge: { fill: '#5b3df5' } },
      // the badge keeps the old colour on its own
      design: { button: { fill: '#e8590c' } },
      tokens: [
        {
          path: 'color.accent',
          type: 'color',
          value: '#5b3df5',
          design: '#e8590c',
        },
      ],
    }).plan;
    expect(plan.edits).toEqual([]);
    expect(plan.agent.map((a) => a.token)).toContain('color.accent');
  });

  it('does not write into a constant that no longer explains what the code shows', () => {
    // the literal moved to 18, but something else still draws 14
    const before = new Map([[theme, 'const t = { ink: 1, radius: 14 };\n']]);
    const l = linkedPlan({
      sources: before,
      bindings: [
        { node: 'card', attr: 'radius', file: theme, literal: raw('14') },
      ],
      shows: { card: { radius: 14 } },
      design: { card: { radius: 20 } },
    });
    expect(l.plan.edits).toHaveLength(1);
    const after = linkedPlan({
      sources: new Map([[theme, 'const t = { ink: 1, radius: 18 };\n']]),
      bindings: [
        { node: 'card', attr: 'radius', file: theme, literal: raw('18') },
      ],
      shows: { card: { radius: 14 } },
      design: { card: { radius: 20 } },
    });
    expect(after.plan.edits).toEqual([]);
    expect(after.plan.agent).toHaveLength(1);
  });
});

describe('planDesignToCode: values a literal can hold', () => {
  const recolour = (file: string, source: string, from: string, to: string) => {
    const sources = new Map([[file, source]]);
    const { plan } = linkedPlan({
      sources,
      bindings: [
        {
          node: 'box',
          attr: 'fill',
          file,
          literal: (l) => l.kind === 'color',
        },
      ],
      shows: { box: { fill: from } },
      design: { box: { fill: to } },
    });
    return {
      plan,
      text: applyEdits(sources, plan.edits).get(file),
    };
  };

  it.each([
    // the alpha a colour had is not lost, and one it gains is written
    [
      'a.css',
      'a{color:#11223380}',
      '#11223380',
      '#445566',
      'a{color:#445566ff}',
    ],
    ['a.css', 'a{color:#112233}', '#112233', '#44556640', 'a{color:#44556640}'],
    ['a.css', 'a{color:#1238}', '#11223388', '#445566cc', 'a{color:#445566cc}'],
    ['a.ts', `const a = '#fff';`, '#ffffff', '#e8590c', `const a = '#e8590c';`],
    // Kotlin and Dart put the alpha first
    ['a.kt', 'Color(0xFF112233)', '#112233', '#e8590c', 'Color(0xFFE8590C)'],
  ])('writes a colour into %s %s', (file, source, from, to, expected) => {
    expect(recolour(file, source, from, to).text).toBe(expected);
  });

  it.each([
    ['a token reference', `const a = '#112233';`, '{color.accent}'],
    ['a colour in another space', `const a = '#112233';`, 'oklch(0.7 0.1 20)'],
    ['alpha in a number without one', 'const a = 0x112233;', '#44556680'],
  ])('hands %s to an agent', (_, source, to) => {
    const { plan } = recolour('a.ts', source, '#112233', to);
    expect(plan.edits).toEqual([]);
    expect(plan.agent).toHaveLength(1);
  });

  it.each(['{size.base}', '1.25rem', '{size.base} * 2'])(
    'hands the token value %s to an agent instead of writing a number read out of it',
    (design) => {
      const { plan } = linkedPlan({
        sources: new Map([[theme, 'export const radius = 14;\n']]),
        bindings: [
          {
            node: 'card',
            attr: 'radius',
            file: theme,
            literal: raw('14'),
            token: 'size.radius',
          },
        ],
        shows: { card: { radius: 14 } },
        design: { card: { radius: design } },
        tokens: [
          { path: 'size.radius', type: 'dimension', value: '14px', design },
        ],
      });
      expect(plan.edits).toEqual([]);
      expect(plan.agent.length).toBeGreaterThan(0);
    },
  );
});

describe('planDesignToCode: sizes', () => {
  /** The file when the design gives a size, bound to its last number, another value. */
  const resized = (
    file: string,
    source: string,
    attr: string,
    from: number,
    to: number,
    relation?: { kind: 'linear'; coefficient: number; offset: number },
  ) => {
    const sources = new Map([[file, source]]);
    const [last] = scanLiterals(file, source)
      .filter((l) => l.kind === 'number')
      .slice(-1);
    const { plan } = linkedPlan({
      sources,
      bindings: [
        {
          node: 'box',
          attr,
          file,
          literal: (l) => l.start === last?.start,
          ...(relation ? { relation } : {}),
        },
      ],
      shows: { box: { [attr]: from } },
      design: { box: { [attr]: to } },
    });
    return applyEdits(sources, plan.edits).get(file);
  };

  it.each([
    ['a.css', '.a { border-radius: 0; }', '.a { border-radius: 16px; }'],
    [
      'a.tsx',
      `const s = { borderRadius: '0' };`,
      `const s = { borderRadius: '16px' };`,
    ],
    [
      'a.tsx',
      'const s = { borderRadius: 0 };',
      'const s = { borderRadius: 16 };',
    ],
    ['a.tsx', 'const a = <Box r="0" />;', 'const a = <Box r="16" />;'],
  ])('writes a size in place of the zero of %s %s', (file, source, after) => {
    expect(resized(file, source, 'radius', 0, 16)).toBe(after);
  });

  it('does not write into a constant whose unit changed since', () => {
    const rem = { kind: 'linear', coefficient: 16, offset: 0 } as const;
    const css = '.a { border-radius: 1rem; }';
    expect(resized('a.css', css, 'radius', 16, 24, rem)).toBe(
      '.a { border-radius: 1.5rem; }',
    );
    const l = linkedPlan({
      sources: new Map([['a.css', css]]),
      bindings: [
        {
          node: 'box',
          attr: 'radius',
          file: 'a.css',
          literal: raw('1'),
          relation: rem,
        },
      ],
      shows: { box: { radius: 16 } },
      design: {},
    });
    const now = new Map([['a.css', '.a { border-radius: 0; }']]);
    const report = check(
      l.contract,
      { values: new Map([['box', { radius: 24 }]]), tokens: new Map() },
      {
        ...l.report.frame,
        nodes: l.report.frame.nodes.map((n) => ({ ...n, paint: {} })),
      },
      now,
    );
    expect(planDesignToCode(l.contract, report, now).edits).toEqual([]);
  });

  it('takes two sizes within half a pixel as one change of their constant', () => {
    const { plan } = linkedPlan({
      sources: new Map([[theme, 'export const w = 100;\n']]),
      bindings: ['a', 'b'].map((node) => ({
        node,
        attr: 'w',
        file: theme,
        literal: raw('100'),
      })),
      shows: { a: { w: 100 }, b: { w: 100 } },
      design: { a: { w: 120 }, b: { w: 120.4 } },
    });
    expect(plan.edits).toMatchObject([
      { to: '120', intends: [{ node: 'a' }, { node: 'b' }] },
    ]);
    expect(plan.agent).toEqual([]);
  });
});

describe('planDesignToCode: changes no constant can take', () => {
  it('hands on the change of a layer the program does not show now', () => {
    const l = linkedPlan({
      sources: new Map([['a.ts', `const a = 'Hello';\n`]]),
      bindings: [
        { node: 'p', attr: 'text', file: 'a.ts', literal: raw('Hello') },
      ],
      shows: { p: { text: 'Hello' }, q: { text: 'There' } },
      design: {},
    });
    const report = (p: string) =>
      check(
        l.contract,
        {
          values: new Map([
            ['p', { text: p }],
            ['q', { text: 'There' }],
          ]),
          tokens: new Map(),
        },
        { ...l.report.frame, nodes: [] },
        new Map([['a.ts', `const a = 'Hello';\n`]]),
      );
    const plan = (p: string) =>
      planDesignToCode(l.contract, report(p), new Map());
    expect(plan('Hello').agent).toEqual([]);
    expect(plan('Goodbye').agent).toMatchObject([
      { node: 'p', from: 'Hello', to: 'Goodbye' },
    ]);
  });

  it('hands on a token whose constant is gone, by the name of a layer that draws it', () => {
    const l = linkedPlan({
      sources: new Map([[theme, `export const accent = '#5b3df5';\n`]]),
      bindings: [
        {
          node: 'button',
          attr: 'fill',
          file: theme,
          literal: raw('#5b3df5'),
          token: 'color.accent',
        },
      ],
      shows: { button: { fill: '#5b3df5' } },
      design: {},
      tokens: [{ path: 'color.accent', type: 'color', value: '#5b3df5' }],
    });
    const now = new Map([[theme, 'export const other = 1;\n']]);
    const report = check(
      l.contract,
      {
        values: new Map([['button', { fill: '#5b3df5' }]]),
        tokens: new Map([['color.accent', '#e8590c']]),
      },
      l.report.frame,
      now,
    );
    expect(planDesignToCode(l.contract, report, now)).toMatchObject({
      edits: [],
      agent: [
        { node: 'button', attr: 'fill', token: 'color.accent', to: '#e8590c' },
      ],
    });
  });

  it('writes a text that changed only its case', () => {
    const sources = new Map([['a.ts', `const a = 'pricing';\n`]]);
    const { plan } = linkedPlan({
      sources,
      bindings: [
        { node: 'p', attr: 'text', file: 'a.ts', literal: raw('pricing') },
      ],
      shows: { p: { text: 'pricing' } },
      design: { p: { text: 'Pricing' } },
    });
    expect(applyEdits(sources, plan.edits).get('a.ts')).toContain(`'Pricing'`);
  });
});

describe('one change after another', () => {
  const source = `const plans = [
  { name: 'Starter' },
  { name: 'Studio' },
];
`;
  const start = () =>
    linkedPlan({
      sources: new Map([['a.ts', source]]),
      bindings: ['Starter', 'Studio'].map((name) => ({
        node: name.toLowerCase(),
        attr: 'text',
        file: 'a.ts',
        literal: raw(name),
      })),
      shows: { starter: { text: 'Starter' }, studio: { text: 'Studio' } },
      design: {},
    }).contract;

  /** What the program shows and what the design says, checked and planned. */
  const step = (
    contract: Contract,
    text: string,
    shows: [string, string],
    design: [string, string],
  ) => {
    const sources = new Map([['a.ts', text]]);
    const ids = ['starter', 'studio'];
    const report = check(
      contract,
      {
        values: new Map(ids.map((id, i) => [id, { text: design[i]! }])),
        tokens: new Map(),
      },
      {
        boundary: 'test',
        viewport: { w: 800, h: 600 },
        nodes: ids.map((key, i) => ({
          key,
          parent: null,
          role: 'p',
          box: { x: 0, y: 0, w: 0, h: 0 },
          paint: {},
          text: shows[i]!,
        })),
      },
      sources,
    );
    const plan = planDesignToCode(contract, report, sources);
    return {
      plan,
      text: applyEdits(sources, plan.edits).get('a.ts') ?? text,
      next: reagree(contract, report, sources),
    };
  };

  it('finds the constant it wrote before, also after a person moved the lines', () => {
    const old: [string, string] = ['Starter', 'Studio'];
    const one: [string, string] = ['Starter', `It's "Studio"`];
    const first = step(start(), source, old, one);
    expect(first.text).toContain(`{ name: 'It\\'s "Studio"' }`);

    // the program shows it: that is the agreed state now
    const agreed = step(first.next, first.text, one, one).next;
    const moved = `import a from 'a';\n${first.text}`;
    const two: [string, string] = ['Starter', 'Team'];
    const second = step(agreed, moved, one, two);
    expect(second.text).toBe(
      `import a from 'a';\n${source}`.replace('Studio', 'Team'),
    );
  });

  it('writes nothing for a constant that is gone, and finds it when its line comes back', () => {
    const gone = source.replace(`  { name: 'Studio' },\n`, '');
    const lost = step(
      start(),
      gone,
      ['Starter', 'Studio'],
      ['Starter', 'Studio'],
    );
    const wanted: [string, string] = ['Starter', 'Team'];
    const without = step(lost.next, gone, ['Starter', 'Studio'], wanted);
    expect(without.plan.edits).toEqual([]);
    expect(without.plan.agent).toHaveLength(1);
    // also when the file changed again meanwhile
    const back = `import a from 'a';\n${source}`;
    const found = step(without.next, back, ['Starter', 'Studio'], wanted);
    expect(found.text).toBe(back.replace('Studio', 'Team'));
  });

  it('keeps the references into a file that was not read', () => {
    const contract = start();
    const { items, tokens, violations, frame } = check(
      contract,
      { values: new Map(), tokens: new Map() },
      { boundary: 'test', viewport: { w: 1, h: 1 }, nodes: [] },
      new Map(),
    );
    const next = reagree(
      contract,
      { items, tokens, violations, frame },
      new Map(),
    );
    expect(next.bindings).toEqual(contract.bindings);
  });
});
