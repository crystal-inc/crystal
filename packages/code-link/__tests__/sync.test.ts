import { describe, expect, it } from 'vitest';
import { check } from '../src/check';
import { scanLiterals } from '../src/literals';
import type { Contract } from '../src/contract';
import { applyEdits, planDesignToCode, reagree } from '../src/sync';
import { unseenUses } from '../src/usedBy';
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
    // the design has it in another space
    [
      'a.ts',
      `const a = '#112233';`,
      '#112233',
      'oklch(0.7 0.1 20)',
      `const a = '#d68585';`,
    ],
    // Kotlin and Dart put the alpha first
    ['a.kt', 'Color(0xFF112233)', '#112233', '#e8590c', 'Color(0xFFE8590C)'],
  ])('writes a colour into %s %s', (file, source, from, to, expected) => {
    expect(recolour(file, source, from, to).text).toBe(expected);
  });

  it.each([
    ['a token reference', `const a = '#112233';`, '{color.accent}'],
    [
      'a colour no one has worked out',
      `const a = '#112233';`,
      'color-mix(in oklab, red, blue)',
    ],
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
    const report = check(
      contract,
      { values: new Map(), tokens: new Map() },
      { boundary: 'test', viewport: { w: 1, h: 1 }, nodes: [] },
      new Map(),
    );
    const next = reagree(contract, report, new Map());
    expect(next.bindings).toEqual(contract.bindings);
  });
});

describe('planDesignToCode: a layer that lets go of its token', () => {
  const recolour = (design: string | undefined) =>
    linkedPlan({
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
      design: { button: { fill: '#e8590c' } },
      tokens: [
        {
          path: 'color.accent',
          type: 'color',
          value: '#5b3df5',
          ...(design ? { design } : {}),
        },
      ],
    }).plan;

  it.each([undefined, '#0f766e'])(
    'never changes the constant of the token (the token itself is %s now)',
    (token) => {
      const plan = recolour(token);
      expect(plan.edits).toEqual([]);
      expect(plan.agent).toContainEqual(
        expect.objectContaining({
          node: 'button',
          to: '#e8590c',
          why: expect.stringContaining('instead of the token color.accent'),
        }),
      );
    },
  );

  it('follows a token that changed to the same colour', () => {
    expect(recolour('#e8590c')).toMatchObject({
      edits: [{ to: '#e8590c', token: 'color.accent', tokenValue: '#e8590c' }],
      agent: [],
    });
  });
});

describe('planDesignToCode: a text that is more than a text', () => {
  const rename = (source: string, to = 'Invoices', others: string[] = []) => {
    const sources = new Map([
      ['src/App.tsx', source],
      ['.crystal/contract.json', '{ "text": "Billing" }'],
    ]);
    const file = 'src/App.tsx';
    const { plan } = linkedPlan({
      sources,
      bindings: [
        { node: 'tab', attr: 'text', file, literal: raw('Billing') },
        ...others.map((node, i) => ({
          node,
          attr: 'text',
          file,
          literal: (l: { raw: string; start: number }) =>
            l.raw === 'Billing' &&
            source.slice(0, l.start).split('Billing').length === i + 2,
        })),
      ],
      shows: Object.fromEntries(
        ['tab', ...others].map((node) => [node, { text: 'Billing' }]),
      ),
      design: { tab: { text: to } },
    });
    return plan;
  };

  it.each([
    ['the argument of a call', `const a = t('Billing');`, 't(…)'],
    [
      'a key compared elsewhere',
      `const tabs = ['Billing'];\nconst a = tab === 'Billing';`,
      'src/App.tsx, line 2',
    ],
    [
      'an attribute elsewhere',
      `const tabs = ['Billing'];\nconst a = <a id="Billing" />;`,
      'src/App.tsx, line 2',
    ],
  ])('hands on %s, and says where', (_, source, says) => {
    const plan = rename(source);
    expect(plan.edits).toEqual([]);
    expect(plan.agent).toMatchObject([
      { to: 'Invoices', why: expect.stringContaining(says) },
    ]);
  });

  it.each([
    ['a value of its own', `const tabs = ['Billing', 'Team'];`],
    ['copy between tags', `const a = <b>Billing</b>;`],
    ['copy beside a string', `const a = <b>Billing</b>, id = 'Billing';`],
    [
      'the child of an element',
      `const a = createElement('b', null, 'Billing');`,
    ],
    [
      'a word inside another string',
      `const a = ['Billing', 'Billing address'];`,
    ],
  ])('writes %s', (_, source) => {
    expect(rename(source).edits).toMatchObject([{ to: 'Invoices' }]);
  });

  it('writes one of two records that say the same', () => {
    const plan = rename(
      `const plans = [{ name: 'Billing' }, { name: 'Billing' }];`,
      'Invoices',
      ['other'],
    );
    expect(plan.edits).toMatchObject([{ to: 'Invoices' }]);
  });

  it('hands on a text of two paragraphs', () => {
    const plan = rename(`const tabs = ['Billing'];`, 'Billing\nand more');
    expect(plan.edits).toEqual([]);
    expect(plan.agent).toMatchObject([
      { why: expect.stringContaining('paragraphs') },
    ]);
  });
});

describe('planDesignToCode: uses the page does not show', () => {
  const css = `/* .old { color: var(--accent) } */
:root { --accent: #5b3df5; }
.btn { background: var(--accent); }
.link, .btn:hover,
.toast { color: var(--accent); }
@media (max-width: 600px) { .btn { border-color: var(--accent); } }
.tile, .btn, .mobile-bar { font-size: 16px; }
`;
  const plan = (
    literal: string,
    attr: string,
    to: string | number,
    classes: string[] = ['btn'],
    file = 'src/styles.css',
  ) => {
    const sources = new Map([[file, css]]);
    const token = attr === 'fill' ? { token: 'color.accent' } : {};
    const l = linkedPlan({
      sources,
      bindings: [
        { node: 'button', attr, file, literal: raw(literal), ...token },
      ],
      shows: { button: { [attr]: attr === 'fill' ? literal : 16 } },
      design: { button: { [attr]: to } },
      ...(attr === 'fill'
        ? {
            tokens: [
              {
                path: 'color.accent',
                type: 'color' as const,
                value: literal,
                design: String(to),
              },
            ],
          }
        : {}),
    });
    const frame = {
      ...l.report.frame,
      nodes: l.report.frame.nodes.map((n) => ({ ...n, classes })),
    };
    return planDesignToCode(l.contract, { ...l.report, frame }, sources);
  };

  it('are listed for a constant other rules read', () => {
    const { edits, agent } = plan('#5b3df5', 'fill', '#e8590c');
    expect(agent).toEqual([]);
    expect(edits).toMatchObject([
      {
        alsoUsedBy: [
          '.link, .btn:hover, .toast (src/styles.css, line 4)',
          '.btn in @media (max-width: 600px) (src/styles.css, line 6)',
        ],
      },
    ]);
  });

  it('are listed for a rule with more selectors', () => {
    expect(plan('16', 'fontSize', 18).edits).toMatchObject([
      { alsoUsedBy: ['.tile, .mobile-bar (src/styles.css, line 7)'] },
    ]);
    expect(
      plan('16', 'fontSize', 18, ['btn', 'tile', 'mobile-bar']).edits[0],
    ).not.toHaveProperty('alsoUsedBy');
  });

  it('are found through nested rules and variables made of the variable', () => {
    const sources = new Map([
      [
        'src/a.scss',
        `$ink: #112233;
.card { color: $ink; .note { &:hover { border-color: $ink; } } }
`,
      ],
      [
        'src/B.vue',
        `<template><p class="card">Hi</p></template>
<style>
:root { --ink: #445566; --edge: var(--ink); }
.panel { border-color: var(--edge); }
</style>`,
      ],
    ]);
    const uses = (file: string, color: string) =>
      unseenUses(sources, {
        boundary: 'web',
        viewport: { w: 800, h: 600 },
        nodes: [
          {
            key: 'body',
            parent: null,
            role: 'body',
            box: { x: 0, y: 0, w: 1, h: 1 },
            paint: {},
            classes: ['card'],
          },
        ],
      })(scanLiterals(file, sources.get(file)!).find((l) => l.raw === color)!);
    expect(uses('src/a.scss', '#112233')).toEqual([
      '.card .note:hover (src/a.scss, line 2)',
    ]);
    expect(uses('src/B.vue', '#445566')).toEqual([
      '.panel (src/B.vue, line 4)',
    ]);
  });

  it('knows a class by the name a CSS module gives it', () => {
    expect(
      plan('16', 'fontSize', 18, ['_btn_1x2y', 'Page_tile__a1'], 'a.module.css')
        .edits,
    ).toMatchObject([{ alsoUsedBy: ['.mobile-bar (a.module.css, line 7)'] }]);
  });
});
