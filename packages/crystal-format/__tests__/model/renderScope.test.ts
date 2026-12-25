import { expect, it } from 'vitest';
import { fc, it as propertyIt } from '@fast-check/vitest';
import {
  childrenOf,
  documentEquals,
  pagesRendering,
  parse,
  restrictToRenderScope,
  withNode,
} from '../../src';
import { projectRenderScope } from '../../src/model/document';

const document = (body: string) => {
  const result = parse(`<Crystal>${body}</Crystal>`, { mode: 'strict' });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.doc;
};

it('preserves nested layout siblings and ancestors while excluding independent page roots', () => {
  const doc = document(`<Page id="page">
    <Frame id="layout" layout="row" w={320} h={50} wSizing="hug" hSizing="hug" gap={20} rotation={15}>
      <Frame id="before" w={100} h={50}/><Frame id="selected" w={200} h={50}/>
    </Frame>
    <Frame id="unrelated" w={500} h={500}/>
  </Page>`);
  const scoped = restrictToRenderScope(doc, { rootIds: ['selected'] });
  expect([...scoped.nodes.keys()].sort()).toEqual([
    'before',
    'layout',
    'selected',
  ]);
  expect(childrenOf(scoped, 'page:page')).toEqual(['layout']);
  expect(childrenOf(scoped, 'node:layout')).toEqual(['before', 'selected']);
  expect(scoped.nodes.get('layout')).toBe(doc.nodes.get('layout'));
});

it('includes transitive component definitions without unrelated content on their pages', () => {
  const doc = document(`<Page id="page">
    <Frame id="hero" w={200} h={100}><Instance id="instance" of="va" ofSet="set-a" w={100} h={50}/></Frame>
    <Frame id="unrelated" w={100} h={100}/>
  </Page><Page id="components">
    <ComponentSet id="set-a" axes={[]} defaultVariant="va" w={100} h={50}>
      <Variant id="va" variant={{}} w={100} h={50}><Instance id="nested" of="vb" ofSet="set-b" w={10} h={10}/></Variant>
    </ComponentSet>
    <Frame id="unrelated-component-page" w={100} h={100}/>
  </Page><Page id="nested-components">
    <ComponentSet id="set-b" axes={[]} defaultVariant="vb" w={10} h={10}>
      <Variant id="vb" variant={{}} w={10} h={10}/>
    </ComponentSet>
    <Frame id="other" w={100} h={100}/>
  </Page>`);
  const scoped = restrictToRenderScope(doc, { rootIds: ['hero'] });
  expect([...scoped.nodes.keys()].sort()).toEqual([
    'hero',
    'instance',
    'nested',
    'set-a',
    'set-b',
    'va',
    'vb',
  ]);
  expect(scoped.pages.map((page) => page.id)).toEqual([
    'page',
    'components',
    'nested-components',
  ]);
  expect(
    documentEquals(
      restrictToRenderScope(scoped, { rootIds: ['hero'] }),
      scoped,
    ),
  ).toBe(true);
});

it('retains definitions referenced by variant even without ofSet', () => {
  const doc =
    document(`<Page id="page"><Instance id="instance" of="va" w={10} h={10}/></Page>
  <Page id="components"><ComponentSet id="set-a" axes={[]} defaultVariant="va" w={10} h={10}><Variant id="va" variant={{}} w={10} h={10}/></ComponentSet></Page>`);
  expect(
    [
      ...restrictToRenderScope(doc, { rootIds: ['instance'] }).nodes.keys(),
    ].sort(),
  ).toEqual(['instance', 'set-a', 'va']);
});

it('retains a nested instance swap selected by its component property default', () => {
  const doc = document(`<Page id="page">
    <Frame id="hero"><Instance id="outer" of="variant" ofSet="set"/></Frame>
    <ComponentSet id="set" axes={[]} defaultVariant="variant" propDefs={[{"id":"icon","name":"Icon","type":"instanceSwap","defaultValue":"alternate","preferredValues":["unrelated"]},{"id":"label","name":"Label","type":"text","defaultValue":"unrelated"}]}>
      <Variant id="variant" variant={{}}><Instance id="nested" of="base-variant" ofSet="base" propRefs={{"mainComponent":"icon"}}/></Variant>
    </ComponentSet>
    <ComponentSet id="base" axes={[]} defaultVariant="base-variant"><Variant id="base-variant" variant={{}}/></ComponentSet>
    <ComponentSet id="alternate" axes={[]} defaultVariant="alternate-variant"><Variant id="alternate-variant" variant={{}}/></ComponentSet>
    <Frame id="unrelated"/>
  </Page>`);
  const scoped = restrictToRenderScope(doc, { rootIds: ['hero'] });
  expect([...scoped.nodes.keys()].sort()).toEqual([
    'alternate',
    'alternate-variant',
    'base',
    'base-variant',
    'hero',
    'nested',
    'outer',
    'set',
    'variant',
  ]);
  const alternate = doc.nodes.get('alternate-variant')!;
  const changed = withNode(doc, {
    ...alternate,
    attrs: { ...alternate.attrs, w: 120 },
  });
  expect(
    documentEquals(
      scoped,
      restrictToRenderScope(changed, { rootIds: ['hero'] }),
    ),
  ).toBe(false);
});

it('retains cross-page and transitive default swaps in both node and page render scopes', () => {
  const doc =
    document(`<Page id="page"><Frame id="hero"><Instance id="outer" of="va" ofSet="set-a"/></Frame></Page>
    <Page id="components">
      <ComponentSet id="set-a" axes={[]} defaultVariant="va" propDefs={[{"id":"icon","name":"Icon","type":"instanceSwap","defaultValue":"set-b"}]}>
        <Variant id="va" variant={{}}><Instance id="nested-a" of="base-variant" ofSet="base" propRefs={{"mainComponent":"icon"}}/></Variant>
      </ComponentSet>
      <ComponentSet id="base" axes={[]} defaultVariant="base-variant"><Variant id="base-variant" variant={{}}/></ComponentSet>
      <Frame id="unrelated-component"/>
    </Page>
    <Page id="swapped">
      <ComponentSet id="set-b" axes={[]} defaultVariant="vb" propDefs={[{"id":"detail","name":"Detail","type":"instanceSwap","defaultValue":"set-c"}]}>
        <Variant id="vb" variant={{}}><Instance id="nested-b" of="base-variant" ofSet="base" propRefs={{"mainComponent":"detail"}}/></Variant>
      </ComponentSet>
    </Page>
    <Page id="leaf"><ComponentSet id="set-c" axes={[]} defaultVariant="vc"><Variant id="vc" variant={{}}><Rect id="painted" w={30} h={30}/></Variant></ComponentSet></Page>
    <Page id="unrelated"><Frame id="unrelated-root"/></Page>`);
  const scoped = restrictToRenderScope(doc, { rootIds: ['hero'] });
  expect([...scoped.nodes.keys()].sort()).toEqual([
    'base',
    'base-variant',
    'hero',
    'nested-a',
    'nested-b',
    'outer',
    'painted',
    'set-a',
    'set-b',
    'set-c',
    'va',
    'vb',
    'vc',
  ]);
  expect(scoped.pages.map((page) => page.id)).toEqual([
    'page',
    'components',
    'swapped',
    'leaf',
  ]);
  expect(pagesRendering(doc, ['page'])).toEqual([
    'page',
    'components',
    'swapped',
    'leaf',
  ]);
  expect(
    documentEquals(
      restrictToRenderScope(scoped, { rootIds: ['hero'] }),
      scoped,
    ),
  ).toBe(true);
});

it.each([false, true])(
  'retains explicit instance swap overrides across pages: %s',
  (crossPage) => {
    const selection = `<Frame id="hero"><Instance id="outer" of="va" ofSet="set-a" props={{"icon":"set-b"}}/></Frame>
    <ComponentSet id="set-a" axes={[]} defaultVariant="va" propDefs={[{"id":"icon","name":"Icon","type":"instanceSwap","defaultValue":"base"}]}>
      <Variant id="va" variant={{}}><Instance id="nested" of="base-variant" ofSet="base" propRefs={{"mainComponent":"icon"}}/></Variant>
    </ComponentSet>
    <ComponentSet id="base" axes={[]} defaultVariant="base-variant"><Variant id="base-variant" variant={{}}/></ComponentSet>`;
    const swapped =
      '<ComponentSet id="set-b" axes={[]} defaultVariant="vb"><Variant id="vb" variant={{}}/></ComponentSet>';
    const doc = document(
      crossPage
        ? `<Page id="page">${selection}</Page><Page id="components">${swapped}</Page>`
        : `<Page id="page">${selection}${swapped}</Page>`,
    );
    const scoped = restrictToRenderScope(doc, { rootIds: ['hero'] });
    expect([...scoped.nodes.keys()].sort()).toEqual([
      'base',
      'base-variant',
      'hero',
      'nested',
      'outer',
      'set-a',
      'set-b',
      'va',
      'vb',
    ]);
  },
);

it('looks up component swaps without treating labels, layer paths or override fields as node ids', () => {
  const field = (component: string, path: string[], value: unknown) => ({
    layerPath: ['nested-layer'],
    property: { kind: 'component-field', component, path },
    value: { kind: 'value', value },
  });
  const overrides = [
    field('componentProperties', ['values'], {
      icon: 'alternate',
      caption: 'other',
    }),
    field('componentProperties', ['values', 'badge'], 'badge-set'),
    {
      layerPath: ['nested-layer'],
      property: { kind: 'node-field', field: 'name' },
      value: { kind: 'value', value: 'unrelated-label' },
    },
  ];
  const doc =
    document(`<Page id="page"><Instance id="instance" of="v" ofSet="set"
      props={{"title":"other"}} overrides={${JSON.stringify(overrides)}}/></Page>
    <Page id="components">
      <ComponentSet id="set" axes={[]} defaultVariant="v" propDefs={[{"id":"title","type":"text","name":"Title","defaultValue":""},{"id":"caption","type":"instanceSwap","name":"Outer badge","defaultValue":"base"}]}>
        <Variant id="v" variant={{}}><Instance id="nested" layer="nested-layer" of="inner-v" ofSet="inner"/></Variant>
      </ComponentSet>
      <ComponentSet id="inner" axes={[]} defaultVariant="inner-v" propDefs={[{"id":"caption","type":"text","name":"Caption","defaultValue":""},{"id":"icon","type":"instanceSwap","name":"Icon","defaultValue":"base"},{"id":"badge","type":"instanceSwap","name":"Badge","defaultValue":"base"}]}>
        <Variant id="inner-v" variant={{}}><Instance id="icon-use" ofSet="base" of="base-v" propRefs={{"mainComponent":"icon"}}/></Variant>
      </ComponentSet>
      <ComponentSet id="base" axes={[]} defaultVariant="base-v"><Variant id="base-v" variant={{}}/></ComponentSet>
    </Page>
    <Page id="swaps"><ComponentSet id="alternate" axes={[]} defaultVariant="av"><Variant id="av" variant={{}}/></ComponentSet>
      <ComponentSet id="badge-set" axes={[]} defaultVariant="bv"><Variant id="bv" variant={{}}/></ComponentSet></Page>
    <Page id="unrelated"><ComponentSet id="other" axes={[]} defaultVariant="ov"><Variant id="ov" variant={{}}/></ComponentSet></Page>`);
  const reads = new Set<string>();
  const scoped = projectRenderScope(
    doc.pages,
    (id) => {
      reads.add(id);
      return doc.nodes.get(id);
    },
    (key) => doc.childOrder.get(key),
    { rootIds: ['instance'] },
  );
  expect(scoped.nodes.has('alternate')).toBe(true);
  expect(scoped.nodes.has('badge-set')).toBe(true);
  expect(scoped.pages.map((page) => page.id)).toEqual([
    'page',
    'components',
    'swaps',
  ]);
  expect(pagesRendering(doc, ['page'])).toEqual([
    'page',
    'components',
    'swaps',
  ]);
  for (const id of [
    'other',
    'unrelated-label',
    'nested-layer',
    'component-field',
    'values',
    'caption',
    'title',
  ]) {
    expect(reads.has(id), id).toBe(false);
  }
});

it('retains token aliases and active and local themes when narrowing node scope', () => {
  const doc =
    document(`<Tokens id="base" name="Base">space.base: spacing = "8"\nspace.card: spacing = "{space.base} * 2"</Tokens>
    <Tokens id="dark" name="Dark" status="disabled">space.base: spacing = "24"</Tokens>
    <Themes><ThemeGroup id="mode" name="Mode" active="light"><Theme id="light" name="Light" sets={{"base":"enabled"}}/><Theme id="dark-mode" name="Dark" sets={{"base":"enabled","dark":"enabled"}}/></ThemeGroup></Themes>
    <Page id="page"><Frame id="hero" themes={{"mode":"dark-mode"}}><Frame id="card" bind={{"layout:gap":{"source":"{space.card}"}}}/></Frame><Frame id="unrelated"/></Page>`);
  const scoped = restrictToRenderScope(doc, { rootIds: ['card'] });
  expect(scoped.tokenSets).toBe(doc.tokenSets);
  expect(scoped.themeGroups).toBe(doc.themeGroups);
  expect(scoped.nodes.get('hero')?.attrs.themes).toEqual({ mode: 'dark-mode' });
  expect(scoped.nodes.get('card')?.attrs.bind).toEqual({
    'layout:gap': { source: '{space.card}' },
  });
  expect([...scoped.nodes.keys()].sort()).toEqual(['card', 'hero']);
});

it.each(['property', 'root override'])(
  'reads a nested %s against the swapped-in component',
  (kind) => {
    const input =
      kind === 'property'
        ? 'props={{"detail":"chosen"}}'
        : 'overrides={[{"layerPath":[],"property":{"kind":"component-field","component":"componentProperties","path":["values","detail"]},"value":{"kind":"value","value":"chosen"}}]}';
    const doc =
      document(`<Page id="canvas"><Instance id="outer" of="av" ofSet="a"/></Page>
    <Page id="library">
      <ComponentSet id="a" axes={[]} defaultVariant="av" propDefs={[{"id":"slot","name":"Slot","type":"instanceSwap","defaultValue":"c"}]}>
        <Variant id="av" variant={{}}><Instance id="nested" layer="nested" of="bv" ofSet="b" propRefs={{"mainComponent":"slot"}} ${input}/></Variant>
      </ComponentSet>
      <ComponentSet id="b" axes={[]} defaultVariant="bv" propDefs={[{"id":"detail","name":"Detail","type":"text","defaultValue":""}]}><Variant id="bv" variant={{}}/></ComponentSet>
      <ComponentSet id="c" axes={[]} defaultVariant="cv" propDefs={[{"id":"detail","name":"Detail","type":"instanceSwap","defaultValue":"fallback"}]}>
        <Variant id="cv" variant={{}}><Instance id="detail-instance" layer="art" of="fallback-v" ofSet="fallback" propRefs={{"mainComponent":"detail"}}/></Variant>
      </ComponentSet>
      <ComponentSet id="fallback" axes={[]} defaultVariant="fallback-v"><Variant id="fallback-v" variant={{}}/></ComponentSet>
    </Page>
    <Page id="artwork"><ComponentSet id="chosen" axes={[]} defaultVariant="chosen-v"><Variant id="chosen-v" variant={{}}/></ComponentSet></Page>`);
    const scoped = restrictToRenderScope(doc, { rootIds: ['outer'] });
    expect(scoped.nodes.has('chosen-v')).toBe(true);
    expect(pagesRendering(doc, ['canvas'])).toContain('artwork');
  },
);

propertyIt.prop([
  fc.array(
    fc.record({
      width: fc.integer({ min: 1, max: 2000 }),
      height: fc.integer({ min: 1, max: 2000 }),
    }),
    { maxLength: 30 },
  ),
])(
  'unrelated page-root additions cannot change a selected frame scope',
  (extras) => {
    const selected =
      '<Frame id="selected" w={100} h={100}><Rect id="child" w={20} h={20}/></Frame>';
    const base = document(`<Page id="page">${selected}</Page>`);
    const expanded = document(
      `<Page id="page">${selected}${extras.map((size, index) => `<Frame id="extra-${index}" w={${size.width}} h={${size.height}}/>`).join('')}</Page>`,
    );
    const scoped = restrictToRenderScope(expanded, { rootIds: ['selected'] });
    expect(documentEquals(scoped, base)).toBe(true);
    expect(
      documentEquals(
        restrictToRenderScope(scoped, { rootIds: ['selected'] }),
        scoped,
      ),
    ).toBe(true);
  },
);
