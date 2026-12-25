import { describe, expect, it } from 'vitest';
import { check } from '../src/check';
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
    expect(plan.agent.map((a) => a.attr)).toContain('color.accent');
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

  it('never writes again to a constant that was lost, also when its line comes back', () => {
    const gone = source.replace(`  { name: 'Studio' },\n`, '');
    const lost = step(
      start(),
      gone,
      ['Starter', 'Studio'],
      ['Starter', 'Studio'],
    );
    const back = step(
      lost.next,
      source,
      ['Starter', 'Studio'],
      ['Starter', 'Team'],
    );
    expect(back.plan.edits).toEqual([]);
    expect(back.plan.agent).toHaveLength(1);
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
