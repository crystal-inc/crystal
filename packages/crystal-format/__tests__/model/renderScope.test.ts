import { expect, it } from 'vitest';
import { fc, it as propertyIt } from '@fast-check/vitest';
import { childrenOf, documentEquals, parse, restrictToRenderScope } from '../../src';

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
  expect([...scoped.nodes.keys()].sort()).toEqual(['before', 'layout', 'selected']);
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
  expect([...scoped.nodes.keys()].sort()).toEqual(['hero', 'instance', 'nested', 'set-a', 'set-b', 'va', 'vb']);
  expect(scoped.pages.map(page => page.id)).toEqual(['page', 'components', 'nested-components']);
  expect(documentEquals(restrictToRenderScope(scoped, { rootIds: ['hero'] }), scoped)).toBe(true);
});

it('retains definitions referenced by variant even without ofSet', () => {
  const doc = document(`<Page id="page"><Instance id="instance" of="va" w={10} h={10}/></Page>
  <Page id="components"><ComponentSet id="set-a" axes={[]} defaultVariant="va" w={10} h={10}><Variant id="va" variant={{}} w={10} h={10}/></ComponentSet></Page>`);
  expect([...restrictToRenderScope(doc, { rootIds: ['instance'] }).nodes.keys()].sort()).toEqual(['instance', 'set-a', 'va']);
});

propertyIt.prop([fc.array(fc.record({ width: fc.integer({ min: 1, max: 2000 }), height: fc.integer({ min: 1, max: 2000 }) }), { maxLength: 30 })])(
  'unrelated page-root additions cannot change a selected frame scope', (extras) => {
    const selected = '<Frame id="selected" w={100} h={100}><Rect id="child" w={20} h={20}/></Frame>';
    const base = document(`<Page id="page">${selected}</Page>`);
    const expanded = document(`<Page id="page">${selected}${extras.map((size, index) => `<Frame id="extra-${index}" w={${size.width}} h={${size.height}}/>`).join('')}</Page>`);
    const scoped = restrictToRenderScope(expanded, { rootIds: ['selected'] });
    expect(documentEquals(scoped, base)).toBe(true);
    expect(documentEquals(restrictToRenderScope(scoped, { rootIds: ['selected'] }), scoped)).toBe(true);
  },
);
