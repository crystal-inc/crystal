import { expect, it } from 'vitest';
import { finalizeSourceImport } from '@repo/workspace/operations';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { HtmlDesignFormat } from '@/features/html-import/core/htmlDesignFormat';
import {
  htmlFragmentFormat,
  plainHtmlFormat,
} from '@/features/html-import/core/htmlDesignFormat';
import { convertHtmlDesign } from '@/features/html-import/core/importHtmlDesign';
import { paperFormat } from '@/features/html-import/paper/paperFormat';

const convert = (format: HtmlDesignFormat, text: string) =>
  convertHtmlDesign(format, text, 'Landing', new AbortController().signal);

it('turns an HTML file into one named frame of editable layers', async () => {
  const ir = await convert(
    plainHtmlFormat,
    '<style>body{margin:0}.row{display:flex;gap:16px;padding:24px;background:#eee}</style><div class="row" id="row"><p style="margin:0">Hello</p><p style="margin:0">World</p></div>',
  );
  const [page] = ir.pages;
  const roots = page!.nodes.filter((node) => page!.rootIds.includes(node.id));
  expect(roots.map((node) => node.name)).toEqual(['Landing']);
  expect(page!.nodes.find((node) => node.name === 'row')?.type).toBe('frame');
  expect(page!.nodes.filter((node) => node.type === 'text')).toHaveLength(2);
  expect(document.querySelector('iframe[title=Import]')).toBeNull();
});

it('turns code copied from Paper into its frame, without a page around it', async () => {
  const ir = await convert(
    paperFormat,
    `<div style={{ display: 'flex', flexDirection: 'column', gap: '24px', width: 1600, height: 'fit-content', padding: '48px', backgroundColor: '#F4F1EA' }}>
      <GrainGradient colors={['#e0eaff', '#241d9a']} style={{ width: 600, height: 300, borderRadius: '16px' }} />
      <div style={{ fontSize: '48px', lineHeight: '56px', color: 'oklch(0.3 0.1 260)' }}>Hello <span style={{ fontWeight: 700 }}>Paper</span></div>
    </div>`,
  );
  const [page] = ir.pages;
  const root = page!.nodes.find((node) => node.id === page!.rootIds[0]);
  expect(page!.rootIds).toHaveLength(1);
  expect(root).toMatchObject({
    name: 'Landing',
    components: { transform: { width: 1600 } },
  });
  expect(page!.nodes.map((node) => node.name)).toContain('Grain Gradient');
  expect(ir.warnings.map((warning) => warning.reason)).toContain(
    'Shader "Grain Gradient" was replaced by its colors',
  );
});

it.each([
  [
    'several elements, laid out by the body',
    '<style>body{display:flex;gap:10px;margin:40px}body > .box{width:50px;height:20px;background:#f00}</style><div class="box"></div><div class="box"></div>',
    { root: { width: 1440, height: 20 }, second: 60, fills: 0 },
  ],
  [
    'one element on a page that is painted',
    '<style>body{background:#111;color:#fff}.box{width:50px;height:20px;background:#f00}</style><div class="box"></div>',
    { root: { width: 1440, height: 20 }, second: undefined, fills: 1 },
  ],
  [
    'one element on its own',
    '<style>.box{width:50px;height:20px;background:#f00}</style><div class="box"></div>',
    { root: { width: 50, height: 20 }, second: undefined, fills: 1 },
  ],
])('takes a piece of a page: %s', async (_name, html, expected) => {
  const ir = await convert(htmlFragmentFormat, html);
  const [root, , second] = ir.pages[0]!.nodes;
  expect(root!.components.transform).toMatchObject(expected.root);
  expect(root!.components.fills?.fills ?? []).toHaveLength(expected.fills);
  expect(second?.components.transform.x).toBe(expected.second);
});

it.each(['   ', '<script>x</script>'])('refuses %j as empty', async (text) => {
  await expect(convert(plainHtmlFormat, text)).rejects.toMatchObject({
    code: 'empty',
  });
});

it('measures text in the font Crystal draws it in', async () => {
  const width = async (family: string) => {
    const ir = await convert(
      plainHtmlFormat,
      `<div style="${family}"><span id="pill" style="display:inline-block;font-size:40px">iiiiiiiiiiiiiiiiiiii</span></div>`,
    );
    const node = ir.pages[0]!.nodes.find(({ name }) => name === 'pill');
    expect(ir.fonts ?? []).toEqual([]);
    return node!.components.transform.width;
  };
  const inter = await width('font-family:Inter');
  const mono = await width("font-family:'Roboto Mono'");
  // A monospace face is far wider here, so the two cannot be one fallback.
  expect(mono).toBeGreaterThan(inter * 1.5);
  // The first catalog family wins, even behind one this machine has.
  expect(await width("font-family:monospace,'Roboto Mono'")).toBe(mono);
  // Without one, or without any font, the text is drawn in Inter.
  expect(await width("font-family:'Not A Font',monospace")).toBe(inter);
  expect(await width('')).toBe(inter);
});

it('lands Paper tokens as Crystal tokens that drive the layers using them', async () => {
  const color = (l: number, c: number, h: number) => ({
    mode: 'oklch',
    value: { mode: 'oklch', l, c, h },
  });
  const token = (name: string, type: string, value: unknown) => ({
    name,
    type,
    value,
  });
  const layer = (label: string, more: object) => ({
    label,
    labelIsModified: true,
    component: 'Frame',
    ...more,
  });
  const payload = {
    topLevelNodeIds: ['card'],
    nodes: {
      card: layer('Card', {
        styles: {
          display: 'flex',
          flexDirection: 'column',
          gap: 't:gap',
          padding: 't:gap',
          width: 't:wide',
          borderRadius: 't:round',
        },
        styleMeta: {
          fill: [{ type: 'solid', color: 't:fog' }],
          borders: { all: { width: '2px', style: 'solid', color: 't:ink' } },
          outerShadow: [{ color: 't:tide', offsetY: '4px', blur: '9px' }],
        },
      }),
      title: layer('Title', {
        component: 'Text',
        styles: {
          fontFamily: 't:font',
          fontSize: 't:lead',
          lineHeight: 't:line',
          letterSpacing: 't:track',
          fontWeight: 't:strong',
        },
        styleMeta: { fill: [{ type: 'solid', color: 't:ink' }] },
        b: { 0: ['a', ['Harbour']] },
      }),
      dot: layer('Dot', {
        styles: { width: '40px', height: '40px', opacity: 't:dim' },
        styleMeta: {
          fill: [
            {
              type: 'solid',
              color: { type: 'alpha', base: 't:tide', alpha: 't:dim' },
            },
          ],
        },
      }),
      stack: layer('Stack', { ref: { id: 'Ca1', props: {} } }),
    },
    parentToChildrenIndex: { card: ['title', 'dot', 'stack'] },
    components: {
      Ca1: {
        name: 'Stack',
        source: `export default () => <div style={{ padding: 'var(--pad)', color: 'var(--ink)', fontSize: 14 }}><p style={{ margin: 0 }}>Inherits</p><p style={{ margin: 0, color: '#ff0000' }}>Own</p></div>;`,
        bindings: { tokens: { '--pad': 't:gap', '--ink': 't:ink' } },
      },
    },
    tokens: {
      't:ink': token('color-ink', 'color', color(0.25341, 0.04728, 248.166)),
      't:fog': token('color-fog', 'color', color(0.95615, 0.00349, 219.533)),
      't:tide': token('color-tide', 'color', color(0.55, 0.08, 205)),
      't:gap': token('spacing-card', 'spacing', '24px'),
      't:wide': token('container-card', 'container', '260px'),
      't:round': token('radius-card', 'radius', '20px'),
      't:dim': token('opacity-muted', 'opacity', 0.4),
      't:font': token('font-display', 'fontFamily', 'Roboto Mono'),
      't:lead': token('text-lead', 'fontSize', '22px'),
      't:line': token('leading-lead', 'lineHeight', '30px'),
      't:track': token('tracking-wide', 'letterSpacing', '0.08em'),
      't:strong': token('font-weight-strong', 'fontWeight', 700),
    },
  };
  const ir = await convert(
    paperFormat,
    `<!--<paper-paste-start data-embed="${JSON.stringify(payload)}"></paper-paste-start>-->`,
  );
  expect(
    JSON.stringify(ir.pages[0]!.nodes.map(({ name }) => name)),
  ).not.toMatch(/tokens-/);

  const doc = await WorkspaceTesting.open({ workspaceId: 'paper-tokens' });
  await finalizeSourceImport(doc, ir, { label: 'Import' });
  const page = doc.getUserPages()[0]!;
  const nodes = ir.pages[0]!.nodes.map(({ id }) =>
    page.sceneGraph.getNode(id)!,
  );
  const bound = Object.fromEntries(
    nodes.flatMap((node) => {
      const sources = Object.entries(
        node.components.valueSources?.sources ?? {},
      );
      return sources.length === 0
        ? []
        : [
            [
              node.name,
              sources
                .map(
                  ([key, { source, modifier }]) =>
                    `${key.replace(/^(fill|stroke|effect):[^:]+/, '$1')} ${source}${modifier ? ` ${modifier.type} ${modifier.value}` : ''}`,
                )
                .sort(),
            ],
          ];
    }),
  );
  expect(bound).toMatchInlineSnapshot(`
    {
      "Dot": [
        "appearance:opacity {opacity-muted}",
        "fill:paint {color-tide} alpha {opacity-muted}",
      ],
      "Landing": [
        "cornerRadius:all {radius-card}",
        "effect:color {color-tide}",
        "fill:paint {color-fog}",
        "layout:gap {spacing-card}",
        "stroke:paint {color-ink}",
        "transform:width {container-card}",
      ],
      "Stack": [
        "layout:paddingBottom {spacing-card}",
        "layout:paddingLeft {spacing-card}",
        "layout:paddingRight {spacing-card}",
        "layout:paddingTop {spacing-card}",
      ],
      "Title text": [
        "fill:paint {color-ink}",
        "text:fontFamily {font-display}",
        "text:fontSize {text-lead}",
        "text:fontWeight {font-weight-strong}",
        "text:letterSpacing {tracking-wide}",
        "text:lineHeight {leading-lead}",
      ],
      "p text": [
        "fill:paint {color-ink}",
      ],
    }
  `);
  await doc.destroy();
});

it('keeps a shader copied on its own', async () => {
  const payload = {
    topLevelNodeIds: ['sky'],
    nodes: {
      sky: {
        component: 'ShaderMeshGradient',
        styles: { width: '80px', height: '40px' },
        propMeta: { colors: [{ color: '#ff0000' }, { color: '#0000ff' }] },
      },
    },
  };
  const ir = await convert(
    paperFormat,
    `<!--<paper-paste-start data-embed="${JSON.stringify(payload)}"></paper-paste-start>-->`,
  );
  expect(ir.programs).toHaveLength(1);
  expect(ir.pages[0]!.nodes[0]!.name).toBe('Landing');
});

const pasted = (payload: object) =>
  `<!--<paper-paste-start data-embed="${JSON.stringify(payload)}"></paper-paste-start>-->`;
const box = (label: string, color: string) => ({
  label,
  labelIsModified: true,
  component: 'Frame',
  styles: { width: '80px', height: '40px' },
  styleMeta: { fill: [{ type: 'solid', color }] },
});

it('lands frames copied together as frames of their own, where they stood', async () => {
  const ir = await convert(
    paperFormat,
    pasted({
      topLevelNodeIds: ['a', 'b'],
      nodes: { a: box('Home', '#ff0000'), b: box('About', '#00ff00') },
      positions: { a: [100, 50], b: [400, 90] },
    }),
  );
  const [page] = ir.pages;
  expect(
    page!.rootIds.map((id) => {
      const { name, components } = page!.nodes.find((node) => node.id === id)!;
      const { x, y, width } = components.transform;
      return [name, x, y, width];
    }),
  ).toEqual([
    ['Home', 0, 0, 80],
    ['About', 300, 40, 80],
  ]);
});

it('keeps the healthy layers of a copy with damaged parts', async () => {
  const ir = await convert(
    paperFormat,
    pasted({
      topLevelNodeIds: ['a'],
      nodes: { a: box('Home', '#ff0000'), b: box('Button', '#0000ff'), c: 7 },
      parentToChildrenIndex: { a: ['b', 5], c: 'none' },
    }),
  );
  expect(ir.pages[0]!.nodes.map(({ name }) => name)).toContain('Button');
});

it.each([
  [
    'an icon',
    `<svg width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="#f00" /></svg>`,
  ],
  ['a text', `<p style={{ color: '#f00' }}>Alone</p>`],
])('takes %s copied on its own', async (_name, code) => {
  const ir = await convert(paperFormat, code);
  expect(ir.pages[0]!.nodes.length).toBeGreaterThan(1);
  expect(ir.pages[0]!.rootIds).toHaveLength(1);
});

it('keeps artwork nested deeper than any page made by hand', async () => {
  const depth = 200;
  const ir = await convert(
    plainHtmlFormat,
    `${'<div style="padding:1px;background:#eee">'.repeat(depth)}<p>Deep</p>${'</div>'.repeat(depth)}`,
  );
  expect(ir.pages[0]!.nodes.some(({ type }) => type === 'text')).toBe(true);
});

it('gives each stop of a gradient the token its own place names', async () => {
  const token = (name: string) => ({ name, type: 'color', value: '#ff0000' });
  const ir = await convert(
    paperFormat,
    pasted({
      topLevelNodeIds: ['a'],
      nodes: {
        a: {
          ...box('Sky', '#000'),
          styleMeta: {},
          styles: {
            width: '80px',
            height: '40px',
            backgroundImage:
              'linear-gradient(90deg, #ff0000 0%, t:two 50%, t:one 100%)',
          },
        },
      },
      tokens: { 't:one': token('one'), 't:two': token('two') },
    }),
  );
  const [node] = ir.pages[0]!.nodes;
  const paint = node!.components.fills!.fills[0]!.paint;
  if (!('stops' in paint)) throw new Error('no gradient');
  const byStop = Object.fromEntries(
    ir.tokens!.bindings.map(({ target, path }) => [
      'stopId' in target ? target.stopId : '',
      path,
    ]),
  );
  expect(paint.stops.map(({ id }) => byStop[id] ?? null)).toEqual([
    null,
    'two',
    'one',
  ]);
});
