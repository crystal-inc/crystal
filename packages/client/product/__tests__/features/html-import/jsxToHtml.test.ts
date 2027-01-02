import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { evaluateModule } from '@/features/html-import/paper/evaluateJsx';
import { jsxToHtml } from '@/features/html-import/paper/jsxToHtml';
import { parseReactCode } from '@/features/html-import/paper/parseReactCode';

const draw = (jsx: string) => {
  const program = parseReactCode(jsx);
  return jsxToHtml((budget) => evaluateModule(program, budget), {
    css: '',
    tokens: { set: 'Paper', values: new Map() },
  });
};

const code = (jsx: string) => {
  const { html, ...rest } = draw(jsx);
  return { ...rest, body: html.slice(html.indexOf('</style>') + 8) };
};

it('writes style objects as React would', () => {
  expect(
    code(
      `<div style={{ boxSizing: 'border-box', width: 1440, flexGrow: 1, lineHeight: 1.2, left: -4, WebkitFontSmoothing: 'antialiased', '--gap': 8, margin: 0 }} />`,
    ).body,
  ).toBe(
    '<div style="box-sizing:border-box;width:1440px;flex-grow:1;line-height:1.2;left:-4px;-webkit-font-smoothing:antialiased;--gap:8;margin:0"></div>',
  );
});

it.each([
  ['bare', `<div style={{ width: 1 }}>x</div>`],
  [
    'exported',
    `import x from 'y';\nexport default function Frame() {\n  return (\n    <div style={{ width: 1 }}>x</div>\n  );\n}`,
  ],
  ['an arrow', `const Frame = () => <div style={{ width: 1 }}>x</div>;`],
  ['commented', `/** From Paper */\n(<div style={{ width: 1 }}>x</div>)`],
])('finds the frame when the code is %s', (_name, source) => {
  expect(code(source)).toEqual({
    body: '<div style="width:1px">x</div>',
    rootSelector: 'body > :not(style)',
    warnings: [],
  });
});

it('keeps several frames copied together as one page', () => {
  const read = code(
    `<div style={{ width: 1 }} />\n<div style={{ width: 2 }} />`,
  );
  expect(read.body.match(/<div/g)).toHaveLength(2);
  expect(read.rootSelector).toBeUndefined();
});

it('keeps text as React would and escapes it', () => {
  expect(
    code(`<p style={{}}>
      Tom &amp; Jerry <b>go</b>{' '}
      {"<home>"}{/* note */}
    </p>`).body,
  ).toBe('<p>Tom &amp; Jerry <b>go</b> &lt;home&gt;</p>');
});

it('writes SVG attributes in the case SVG reads', () => {
  expect(
    code(
      `<svg viewBox="0 0 4 4" className="i" style={{ width: 4 }}><linearGradient gradientUnits="userSpaceOnUse"><stop stopColor="#fff" /></linearGradient><path strokeWidth="2" fillRule="evenodd" clipPath="url(#a)" d="M0 0" onClick={go} /></svg>`,
    ).body,
  ).toBe(
    '<svg viewBox="0 0 4 4" class="i" style="width:4px"><linearGradient gradientUnits="userSpaceOnUse"><stop stop-color="#fff"></stop></linearGradient><path stroke-width="2" fill-rule="evenodd" clip-path="url(#a)" d="M0 0"></path></svg>',
  );
});

it('stands a shader in with its own colours and says so', () => {
  const read = code(
    `<div style={{}}><MeshGradient colors={['#e0eaff', '#241d9a']} speed={1} style={{ width: 300, height: 200 }} /></div>`,
  );
  expect(read.body).toBe(
    '<div><div aria-label="Mesh Gradient" style="width:300px;height:200px;background-image:linear-gradient(135deg, #e0eaff, #241d9a)"></div></div>',
  );
  expect(read.warnings).toEqual([
    {
      feature: 'Effect',
      reason: 'Shader "Mesh Gradient" was replaced by its colors',
    },
  ]);
});

it('draws the components Paper copies along, each with its own props', () => {
  const { html, warnings, rootSelector } = draw(
    readFileSync(
      new URL('./fixtures/paperComponents.tsx.txt', import.meta.url),
      'utf8',
    ),
  );
  const texts = [
    ...html.replace(/<style>.*?<\/style>/, '').matchAll(/>([^<]+)/g),
  ]
    .map(([, text]) => text!.trim())
    .filter(Boolean);
  expect(texts.join('|')).toBe(
    'Open water|164 nm|Hel to Visby|1|Hel|2|Hoburgen|3|Visby|' +
      'Open water|188 nm|Gdynia to Bornholm|1|Gdynia|2|Łeba|3|Ustka|4|Rønne|Fair wind for 4 stops|' +
      'Short|12 nm|Harbour loop|1|Hel|2|Hoburgen|3|Visby',
  );
  expect(html.match(/aria-label="Route Card"/g)).toHaveLength(3);
  expect(html).toContain('padding:32px;');
  expect(rootSelector).toBeDefined();
  expect(warnings).toEqual([]);
});

it.each([
  ['a helper', `const px = (n: number) => n * 2;`, `{px(4)}`, '8'],
  ['a list of a length', '', `{Array.from({ length: 3 }, (_, i) => i)}`, '012'],
  ['a filter', '', `{['a', '', 'b'].filter((x) => x !== '').join('-')}`, 'a-b'],
  ['a fallback', `const t: { a?: string } = {};`, `{t.a ?? 'none'}`, 'none'],
  ['a cast', '', `{('x' as string)!}`, 'x'],
  ['loose equality', '', `{1 == '1' ? 'a' : 'b'}{1 != '1' ? 'a' : 'b'}`, 'ab'],
  ['a search from a place', '', `{['A', 'B'].indexOf('A', 1)}`, '-1'],
  ['another base', '', `{(255).toString(16)}`, 'ff'],
  ['what draws nothing', '', `{false}{null}{undefined}{0}`, '0'],
])('works out %s', (_name, before, inside, expected) => {
  const read = code(
    `${before}\nexport default function () { return <p style={{}}>${inside}</p>; }`,
  );
  expect(read.body).toBe(`<p>${expected}</p>`);
  expect(read.warnings).toEqual([]);
});

it('draws a component written below its export', () => {
  const read = code(
    `export default C; const label = text(); function C() { return <p style={{}}>{label}</p>; } function text() { return 'x'; }`,
  );
  expect(read.body).toBe('<p>x</p>');
});

it.each([
  `{''.constructor.constructor('return 1')()}`,
  `{[].__proto__.x}`,
  `{globalThis.document.title}`,
  `{fetch('https://example.invalid')}`,
])('reaches nothing outside the module: %s', (inside) => {
  const read = code(`<p style={{}}>${inside}</p>`);
  expect(read.body).toBe('<p></p>');
  expect(read.warnings).toHaveLength(1);
});

it.each([
  `'x'.includes(big)`,
  `['x'].join(big)`,
  `['x'].slice(big).length`,
  `'x'.repeat(big)`,
  `Math.max(big)`,
  `Array.from({ length: big }).length`,
])('never turns a list into text or a number: %s', (inside) => {
  const read = code(
    `const f = (l, n) => n === 0 ? l : f([l, l], n - 1); const big = f([], 60); export default () => <p style={{}}>{${inside}}</p>;`,
  );
  expect(read.body).toBe('<p></p>');
  expect(read.warnings).toHaveLength(1);
});

it.each([
  ['a component drawing itself', `const A = () => <A />;`],
  [
    'a function calling itself',
    `const f = (n) => f(n + 1); const A = () => <p style={{}}>{f(0)}</p>;`,
  ],
  [
    'text without end',
    `const A = () => <p style={{}}>{'xxxxxxxxxx'.repeat(9999999)}</p>;`,
  ],
  [
    'lists that double',
    `const f = (l, n) => n === 0 ? l : f([l, l], n - 1); const A = () => <p style={{}}>{f([], 60)}</p>;`,
  ],
  [
    'elements that double',
    `const f = (l, n) => n === 0 ? l : f(<b>{l}{l}</b>, n - 1); const A = () => <p style={{}}>{f('x', 60)}</p>;`,
  ],
  [
    'a list of long lists',
    `const l = Array.from({ length: 1000000 }); const A = () => <p style={{}}>{Array.from({ length: 5000 }, () => l).flat().length}</p>;`,
  ],
  [
    'a very long list',
    `const A = () => <p style={{}}>{Array.from({ length: 40000000 }).length}</p>;`,
  ],
  [
    'a list for every letter of a long text',
    `const A = () => <p style={{}}>{'x'.repeat(40000000).split('').length}</p>;`,
  ],
  [
    'a list from a long text',
    `const A = () => <p style={{}}>{Array.from('x'.repeat(40000000)).length}</p>;`,
  ],
  [
    'a long list copied often',
    `const l = Array.from({ length: 900000 }); const A = () => <p style={{}}>{Array.from({ length: 5000 }, () => Array.from(l).length)}</p>;`,
  ],
  [
    'a long list of nothing joined often',
    `const l = Array.from({ length: 900000 }, () => ''); const A = () => <p style={{}}>{Array.from({ length: 5000 }, () => l.join('').length)}</p>;`,
  ],
  [
    'long lists made often',
    `const A = () => <p style={{}}>{Array.from({ length: 5000 }, () => Array.from({ length: 900000 }).length)}</p>;`,
  ],
  [
    'entries listed often',
    `const o = Object.entries(Array.from({ length: 900000 })); const A = () => <p style={{}}>{Array.from({ length: 5000 }, () => Object.keys(o).length)}</p>;`,
  ],
  [
    'long text joined',
    `const t = 'x'.repeat(1000000); const A = () => <p style={{}}>{Array.from({ length: 5000 }, () => t).join('')}</p>;`,
  ],
  [
    'long text copied often',
    `const t = 'x'.repeat(1000000); const A = () => <p style={{}}>{Array.from({ length: 100000 }, () => t.toUpperCase().length)}</p>;`,
  ],
  [
    'long texts compared often',
    `const a = 'x'.repeat(1000000); const b = 'x'.repeat(1000000); const A = () => <p style={{}}>{Array.from({ length: 100000 }, () => a === b)}</p>;`,
  ],
  [
    'long text drawn often',
    `const t = 'x'.repeat(1000000); const A = () => <p style={{}}>{Array.from({ length: 100000 }, () => t)}</p>;`,
  ],
])(
  'stops at %s',
  (_name, source) => {
    expect(() => draw(source)).toThrow(
      expect.objectContaining({ code: 'limit-exceeded' }),
    );
  },
  60_000,
);

it.each(['color-mix( in oklab, red, blue)', 'color-mix( red, blue)'])(
  'mixes colors in one color space: %s',
  (color) => {
    expect(code(`<p style={{ color: '${color}' }} />`).body).toMatch(
      /^<p style="color:color-mix\( ?in oklab, red, blue\)">/,
    );
  },
);

it('writes an image layer painted by its background as a box', () => {
  expect(
    code(`<img style={{ backgroundImage: 'url(https://a.test/b.png)' }} />`)
      .body,
  ).toBe('<div style="background-image:url(https://a.test/b.png)"></div>');
});

it('never runs the code: what is computed is left out and reported', () => {
  const read = code(
    `<div style={{ width: size }}>{items.map((i) => <p style={{}}>{i}</p>)}{title}</div>`,
  );
  expect(read.body).toBe('<div></div>');
  expect(read.warnings.length).toBeGreaterThanOrEqual(2);
});

it.each([
  'hello there',
  'const a = 1;',
  // Its styles are somewhere else.
  '<div className="flex p-4">x</div>',
])('refuses %s', (source) => {
  expect(() => draw(source)).toThrow(
    expect.objectContaining({ code: 'paper-unreadable' }),
  );
});
