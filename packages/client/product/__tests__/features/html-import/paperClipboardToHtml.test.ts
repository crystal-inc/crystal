import { expect, it } from 'vitest';
import { withDesignPrograms } from '@/features/html-import/core/withDesignPrograms';
import { paperFormat } from '@/features/html-import/paper/paperFormat';

type Payload = Record<string, unknown>;

const copied = (payload: Payload): string =>
  `<meta charset='utf-8'><!--<paper-paste-start data-embed="${JSON.stringify({
    fileId: 'F1',
    ...payload,
  })}"></paper-paste-start>--><span>Node IDs: a1</span>`;

const read = (payload: Payload) => paperFormat.read(copied(payload));

const frame = (more: Payload = {}): Payload => ({
  label: 'Frame',
  component: 'Frame',
  styles: {},
  styleMeta: {},
  ...more,
});
/** One frame with one layer in it. */
const inFrame = (layer: Payload, more: Payload = {}): Payload => ({
  topLevelNodeIds: ['f'],
  nodes: { f: frame(), n: frame(layer) },
  parentToChildrenIndex: { f: ['n'] },
  ...more,
});
const solid = (color: unknown) => ({ type: 'solid', color });
const black = { mode: 'hex', value: { mode: 'oklch', l: 0, c: 0, h: 0 } };

const TOKENS = {
  't:1-0': { id: 't:1-0', name: 'ink', type: 'color', value: black },
  't:2-0': { id: 't:2-0', name: 'card', type: 'radius', value: '8px' },
  't:3-0': { id: 't:3-0', name: 'dim', type: 'opacity', value: 0.4 },
};

it('declares the value of every token under the names the design uses', async () => {
  const { html, tokens } = await read(
    inFrame(
      {
        label: 'Card',
        labelIsModified: true,
        styles: { borderRadius: 't:2-0' },
        styleMeta: {
          fill: [solid({ type: 'alpha', base: 't:1-0', alpha: 't:3-0' })],
        },
      },
      {
        tokens: TOKENS,
        components: {
          Ca1: {
            name: 'Card',
            source: 'export default () => null',
            bindings: { tokens: { '--ink-alias': 't:1-0' } },
          },
        },
      },
    ),
  );
  expect(html).toContain(
    ':root{--t-1-0:#000000;--ink:#000000;--t-2-0:8px;--card:8px;--t-3-0:40%;--dim:40%;--ink-alias:#000000}',
  );
  expect(html).toContain('border-radius:var(--t-2-0)');
  expect(html).toContain(
    'background-color:color-mix(in oklab, var(--t-1-0) var(--t-3-0), transparent)',
  );
  const ink = { path: 'ink', type: 'color', source: '#000000' };
  expect(tokens!.values.get('--ink-alias')).toEqual(ink);
  expect(tokens!.values.get('--t-1-0')).toEqual(ink);
  const [[mark, layer] = []] = [...tokens!.layers];
  expect(html).toContain(`<div aria-label="${mark}" aria-label="Card"`);
  expect(layer).toMatchObject({
    name: 'Card',
    style: { borderRadius: 'var(--t-2-0)' },
  });
});

it('notes the tokens a text inherits, until a layer sets its own value', async () => {
  const words = { component: 'Text', b: { 0: ['a', ['Hi']] } };
  const { tokens } = await read({
    topLevelNodeIds: ['f'],
    nodes: {
      f: frame({ styles: { fontSize: 't:a-0', letterSpacing: 't:b-0' } }),
      x: frame({ ...words, label: 'X', labelIsModified: true }),
      y: frame({
        ...words,
        label: 'Y',
        labelIsModified: true,
        styles: { fontSize: '9px', letterSpacing: '1px' },
      }),
    },
    parentToChildrenIndex: { f: ['x', 'y'] },
    tokens: {
      't:a-0': { name: 'lead 1.5', type: 'fontSize', value: '22px' },
      't:b-0': { name: 'wide', type: 'letterSpacing', value: '0.08em' },
    },
  });
  expect([...tokens!.layers.values()].map(({ name }) => name)).toEqual([
    'Frame',
    'X',
  ]);
  expect([...new Set(tokens!.values.values())]).toEqual([
    { path: 'lead-1-5', type: 'fontSize', source: '22px' },
    { path: 'wide', type: 'letterSpacing', source: '8%' },
  ]);
});

it('keeps the value of a token Crystal has no kind for, and reports it', async () => {
  const { html, tokens, warnings } = await read(
    inFrame(
      { styles: { boxShadow: 't:1-0' } },
      { tokens: { 't:1-0': { name: 'lift', type: 'shadow', value: '0 1px' } } },
    ),
  );
  expect(html).toContain('--lift:0 1px');
  expect(tokens).toBeUndefined();
  expect(warnings).toMatchObject([
    { feature: 'Token', reason: expect.stringContaining('lift') as string },
  ]);
});

it('stacks fills top first and measures a gradient centre from the bottom', async () => {
  const { html } = await read(
    inFrame({
      styleMeta: {
        fill: [
          solid(black),
          {
            type: 'gradient',
            shape: 'radial',
            center: { x: 0.7, y: 0.8 },
            length: 0.8,
            crossAxisLength: 1.2,
            stops: [
              { color: '#ff0000', position: 0 },
              { color: '#0000ff', position: 1 },
            ],
          },
          { ...solid('#00ff00'), isVisible: false },
        ],
      },
    }),
  );
  expect(html).toContain('background-color:#000000');
  expect(html).toContain(
    'background-image:radial-gradient(ellipse 60% 40% at 70% 20% in oklab, #ff0000 0%, #0000ff 100%)',
  );
  expect(html).not.toContain('#00ff00');
});

it('addresses pictures at Paper, and only by a plain id', async () => {
  const image = { type: 'image', imageId: 'I1' };
  const at = (extension: string) =>
    read(
      inFrame(
        { styleMeta: { fill: [image] } },
        { images: { I1: { id: 'I1', extension } } },
      ),
    );
  expect((await at('png')).html).toContain(
    'https://app.paper.design/file-assets/F1/I1.png',
  );
  expect((await at('png/../../x')).html).not.toContain('url(');
});

it('leaves out a token that comes back to itself, not the design', async () => {
  const { html, tokens, warnings } = await read(
    inFrame(
      { styleMeta: { fill: [solid('#ff0000')] } },
      {
        tokens: {
          ...TOKENS,
          't:a': { name: 'a', type: 'color', value: 't:b' },
          't:b': { name: 'b', type: 'color', value: 't:a' },
        },
      },
    ),
  );
  expect(html).toContain('background-color:#ff0000');
  expect(tokens!.values.has('--ink')).toBe(true);
  expect(warnings.map(({ reason }) => reason).join()).toContain('a, b');
});

it.each([
  [
    'tokens that each name the one before twice',
    Object.fromEntries(
      Array.from({ length: 60 }, (_, at) => [
        `t:${at}`,
        {
          name: `t${at}`,
          type: 'fontFamily',
          value: at === 0 ? 'Inter' : `t:${at - 1} t:${at - 1}`,
        },
      ]),
    ),
    {},
  ],
  [
    'a long token under many names',
    { 't:0': { name: 't', type: 'fontFamily', value: 'x'.repeat(1_000_000) } },
    Object.fromEntries(
      Array.from({ length: 5_000 }, (_, at) => [`--name-${at}`, 't:0']),
    ),
  ],
])('reads a design with %s', async (_name, tokens, names) => {
  const { html } = await read(
    inFrame(
      { styleMeta: { fill: [solid('#ff0000')] } },
      {
        tokens,
        components: {
          C: { name: 'C', source: '', bindings: { tokens: names } },
        },
      },
    ),
  );
  expect(html).toContain('background-color:#ff0000');
  expect(html.length).toBeLessThan(100_000_000);
});

it('writes the lengths of borders and shadows, tokens and plain numbers', async () => {
  const { html } = await read(
    inFrame(
      {
        styleMeta: {
          borders: { all: { width: 't:2-0', color: 'red' } },
          outerShadow: [{ color: 'red', offsetY: 't:2-0', blur: 4 }],
        },
      },
      { tokens: TOKENS },
    ),
  );
  expect(html).toContain('border-width:var(--t-2-0)');
  expect(html).toContain('box-shadow:red 0px var(--t-2-0) 4px 0px');
});

it('names a font kept in a token', async () => {
  const { html } = await read(
    inFrame({ component: 'Text', styles: { fontFamily: 'var(--face)' } }),
  );
  expect(html).toContain('font-family:var(--face)');
});

it('reads a design with a layer named like the end of the copy', async () => {
  const { html } = await read(
    inFrame({ label: 'Hero </paper-paste-start>', labelIsModified: true }),
  );
  expect(html).toContain('aria-label="Hero &lt;/paper-paste-start&gt;"');
});

it('writes paragraphs in their order with the style of each run', async () => {
  const { html } = await read(
    inFrame({
      component: 'Text',
      styles: { fontFamily: 'Inter' },
      styleMeta: { fill: [solid(black)] },
      b: {
        0: ['a1', ['second <b>']],
        1: ['a0', ['first ', ['bold', { styles: { fontWeight: 700 } }]]],
      },
    }),
  );
  expect(html).toMatch(
    /first <span style="font-weight:700">bold<\/span><br\/?>second &lt;b&gt;/,
  );
  expect(html).toContain('color:#000000');
  expect(html).toContain('font-family:&quot;Inter&quot;, system-ui');
});

it('leaves hidden layers out and keeps the names of the rest', async () => {
  const { html } = await read({
    topLevelNodeIds: ['f'],
    nodes: {
      f: frame(),
      a: frame({ label: 'Hero', labelIsModified: true }),
      b: frame({ label: 'Secret', labelIsModified: true, isVisible: false }),
      c: frame({ label: 'Rectangle', component: 'Rectangle' }),
      d: frame({ label: 'Instance', ref: { id: 'Ca1', props: {} } }),
    },
    parentToChildrenIndex: { f: ['a', 'b', 'c', 'd'] },
    components: {
      Ca1: { name: 'Card', source: 'export default () => <div />' },
    },
  });
  expect(
    [...html.matchAll(/aria-label="([^"]*)"/g)].map(([, name]) => name),
  ).toEqual(['Frame', 'Hero', 'Rectangle', 'Card']);
});

it('places several frames as they stood on the canvas', async () => {
  const { html } = await read({
    topLevelNodeIds: ['a', 'b'],
    nodes: {
      a: frame({ styles: { width: '100px', height: '50px', left: '-20px' } }),
      b: frame({ styles: { width: '100px' }, tempHeight: 80 }),
    },
    positions: { a: [-20, 10], b: [100, 30] },
  });
  expect(html).toContain('position:relative;width:220px;height:100px');
  expect(html).toMatch(/left:0;flex-shrink:0;position:absolute;top:0"/);
  expect(html).toMatch(/left:120px;top:20px/);
});

const CARD = `
import Badge from 'paper:components/Ca2';
export default function Card({ title, items, footer }) {
  return (
    <div $id="a" style={{ padding: 4 }}>
      <h2 $id="t">{title}</h2>
      <Badge $id="g"><i $id="s">in</i></Badge>
      {items.map((item) => <p $id="j" key={item}>{item}</p>)}
      {footer}
    </div>
  );
}`;
const BADGE = `export default ({ children }) => <b $id="a"><u $id="c">!</u>{children}</b>;`;

const instance = (overrides: Payload, ref: Payload = {}): Payload => ({
  topLevelNodeIds: ['i'],
  nodes: {
    i: frame({
      styles: { width: '300px' },
      ref: {
        id: 'Ca1',
        props: { title: 'Route', items: ['Hel', 'Visby'], footer: null },
        overrides,
        ...ref,
      },
    }),
    slot: frame({ label: 'Extra', labelIsModified: true }),
  },
  parentToChildrenIndex: { i: ['slot'] },
  slots: { slot: 'footer' },
  components: {
    Ca1: { name: 'Card', source: CARD },
    Ca2: { name: 'Badge', source: BADGE },
  },
});

it('draws an instance from its component, with its style and slots', async () => {
  const { html, warnings } = await read(instance({}));
  expect(warnings).toEqual([]);
  expect(html).toMatch(/style="padding:4px;width:300px/);
  expect(html).toContain('Route');
  expect(html).toMatch(/Hel[^]*Visby[^]*aria-label="Extra"/);
  expect(html).not.toContain('$id');
});

it('places an instance whose component draws its element in a fragment', async () => {
  const { html } = await read({
    topLevelNodeIds: ['a', 'b'],
    nodes: Object.fromEntries(
      ['a', 'b'].map((id) => [
        id,
        frame({
          label: id,
          labelIsModified: true,
          styles: { width: '320px', height: '180px' },
          ref: { id: 'T', props: {}, overrides: {} },
        }),
      ]),
    ),
    positions: { a: [0, 0], b: [400, 0] },
    components: {
      T: { name: 'Tile', source: `export default () => <><div>A</div></>` },
    },
  });
  expect(html).toMatch(
    /aria-label="b"[^>]*width:320px;height:180px;position:absolute;left:400px/,
  );
});

it('applies overrides to list items, nested instances and what fills them', async () => {
  const text = (value: string) => ({ b: { 0: ['a', [value]] } });
  const { html } = await read(
    instance({
      t: text('Renamed'),
      'j@Hel': text('Looped'),
      'g.c': text('Nested'),
      'g.s[slot-children]': text('Slotted'),
      'g.$root': { styles: { opacity: 0.5 } },
      'j@Visby': { isVisible: false },
    }),
  );
  for (const shown of ['Renamed', 'Looped', 'Nested', 'Slotted', 'opacity:0.5'])
    expect(html).toContain(shown);
  for (const replaced of ['Route', '>Hel<', 'Visby', '>!<', '>in<'])
    expect(html).not.toContain(replaced);
});

it('reports a component it cannot read, and keeps the rest', async () => {
  const payload = instance({});
  const { html, warnings } = await read({
    ...payload,
    components: { Ca1: { name: 'Card', source: 'export default <' } },
  });
  expect(warnings.map(({ reason }) => reason).join()).toContain('"Card"');
  expect(html).toContain('aria-label="Extra"');
});

it('gives each icon its own gradient ids', async () => {
  const icon = {
    component: 'SVG',
    tag: 'svg',
    svgNonRenderedElements: [
      { name: 'linearGradient', type: 'element', attributes: { id: 'g' } },
    ],
  };
  const { html } = await read({
    topLevelNodeIds: ['f'],
    nodes: {
      f: frame(),
      x: frame(icon),
      y: frame({
        component: 'SVGVisualElement',
        tag: 'rect',
        styleMeta: { svgFill: { type: 'generic', value: 'url(#g)' } },
      }),
    },
    parentToChildrenIndex: { f: ['x'], x: ['y'] },
  });
  expect(html).toContain('id="px-g"');
  expect(html).toContain('fill="url(#px-g)"');
});

it('keeps the paint a shape has of its own', async () => {
  const shape = (more: Payload = {}) =>
    frame({ component: 'SVGVisualElement', tag: 'rect', ...more });
  const { html } = await read({
    topLevelNodeIds: ['f'],
    nodes: {
      f: frame(),
      s: frame({ component: 'SVG', tag: 'svg' }),
      own: shape({ props: { fill: '#ff0000' } }),
      hidden: shape({
        props: { fill: '#ff0000' },
        styleMeta: { svgFill: { color: '#00ff00', isVisible: false } },
      }),
      none: shape(),
    },
    parentToChildrenIndex: { f: ['s'], s: ['own', 'hidden', 'none'] },
  });
  expect(
    [...html.matchAll(/<rect[^>]* fill="([^"]*)"/g)].map(([, fill]) => fill),
  ).toEqual(['#ff0000', 'none', 'none']);
});

it('refuses data it cannot read', async () => {
  await expect(
    paperFormat.read(
      '<!--<paper-paste-start data-embed="{oops"></paper-paste-start>-->',
    ),
  ).rejects.toMatchObject({ code: 'paper-unreadable' });
});

it('carries a shader past the capture and lands it as the fill of its layer', async () => {
  const { html, programs, warnings } = await read(
    inFrame({
      label: 'Sky',
      labelIsModified: true,
      component: 'ShaderMeshGradient',
      styles: { width: '80px', height: '40px' },
      props: { speed: 0, distortion: 0.4 },
      propMeta: { colors: [{ color: '#ff0000' }, { color: '#0000ff' }] },
    }),
  );
  expect(warnings).toEqual([]);
  const [[mark, program] = []] = [...programs!];
  expect(html).toContain(`aria-label="${mark}"`);
  expect(program).toMatchObject({ name: 'Sky' });

  const gradient = { paint: { type: 'linear-gradient' }, opacity: 1 };
  const node = (name: string) => ({
    name,
    components: { fills: { fills: [{ paint: { type: 'solid' } }, gradient] } },
  });
  const ir = withDesignPrograms(
    { pages: [{ nodes: [node(mark!), node('Other')] }] } as never,
    programs!,
  );
  expect(ir.programs).toEqual([program!.definition]);
  expect(ir.pages[0]!.nodes).toMatchObject([
    {
      name: 'Sky',
      components: {
        fills: {
          fills: [
            { paint: { type: 'solid' } },
            {
              paint: { type: 'program', programId: program!.definition.id },
              opacity: 1,
            },
          ],
        },
      },
    },
    { name: 'Other', components: { fills: { fills: [{}, gradient] } } },
  ]);
});

it('lands a shader over a picture as an effect on the layer with that picture', async () => {
  const { html, programs, warnings } = await read(
    inFrame({
      label: 'Glass',
      labelIsModified: true,
      component: 'ShaderFlutedGlass',
      styles: { width: '80px', height: '40px', borderRadius: '8px' },
      props: { image: 'https://a.b/c.png' },
    }),
  );
  expect(warnings).toEqual([]);
  const [[mark, program] = []] = [...programs!];
  expect(html).toContain('aria-label="Glass"');
  expect(html).toContain('url(&quot;https://a.b/c.png&quot;)');
  const fills = [{ paint: { type: 'image' } }];
  const ir = withDesignPrograms(
    {
      pages: [{ nodes: [{ name: mark, components: { fills: { fills } } }] }],
    } as never,
    programs!,
  );
  expect(ir.pages[0]!.nodes[0]).toMatchObject({
    name: 'Glass',
    components: {
      fills: { fills },
      effects: {
        effects: [{ type: 'program', programId: program!.definition.id }],
      },
    },
  });
});

it.each([
  ['as the shader has it by itself', {}, '50% 50%;background-size:contain'],
  ['as set', { fit: 'cover', originX: 0 }, '0% 50%;background-size:cover'],
])('places the picture of a shader %s', async (_name, set, expected) => {
  const { html } = await read(
    inFrame({
      component: 'ShaderWater',
      styles: { width: '100px', height: '100px' },
      props: { image: 'https://a.b/c.png', ...set },
    }),
  );
  expect(html).toContain(`background-position:${expected}`);
});

it('gives a shader its colors with their opacity', async () => {
  const { programs } = await read(
    inFrame({
      component: 'ShaderMeshGradient',
      styles: { width: '80px', height: '40px' },
      propMeta: {
        colors: [
          { color: { type: 'alpha', base: '#ff0000', alpha: 0.5 } },
          { color: '#00ff00' },
        ],
      },
    }),
  );
  const [{ definition } = { definition: undefined }] = [...programs!.values()];
  const [first] = definition!.inputs.filter(({ type }) => type === 'color');
  expect(first!.default).toEqual([1, 0, 0, expect.closeTo(0.5, 2)]);
});

it('shows the picture of a shader that cannot be drawn over it', async () => {
  const { html, programs, warnings } = await read(
    inFrame({
      label: 'Heatmap',
      component: 'ShaderHeatmap',
      styles: { width: '80px', height: '40px' },
      props: { image: 'https://a.b/c.png' },
    }),
  );
  expect(programs).toBeUndefined();
  expect(html).toContain('background-image:url(&quot;https://a.b/c.png&quot;)');
  expect(warnings).toMatchObject([
    { reason: 'Shader "Heatmap" was replaced by its picture' },
  ]);
});

it('draws a layer once, however many layers claim it', async () => {
  const ids = Array.from({ length: 60 }, (_, index) => `n${index}`);
  const { html } = await read({
    topLevelNodeIds: ['n0'],
    nodes: Object.fromEntries(ids.map((id) => [id, frame()])),
    parentToChildrenIndex: Object.fromEntries(
      ids
        .slice(0, -1)
        .map((id, index) => [id, [ids[index + 1], ids[index + 1]]]),
    ),
  });
  expect(html.match(/<div/g)).toHaveLength(60);
});

it('draws a layer that holds itself once', async () => {
  const { html } = await read(
    inFrame({}, { parentToChildrenIndex: { f: ['n'], n: ['f'] } }),
  );
  expect(html.match(/<div/g)).toHaveLength(2);
});

it('reads a design of 100 000 layers', async () => {
  const ids = Array.from({ length: 100_000 }, (_, index) => `n${index}`);
  const { html } = await read({
    topLevelNodeIds: ['f'],
    nodes: Object.fromEntries(['f', ...ids].map((id) => [id, frame()])),
    parentToChildrenIndex: { f: ids },
  });
  expect(html.match(/<div/g)).toHaveLength(100_001);
});
