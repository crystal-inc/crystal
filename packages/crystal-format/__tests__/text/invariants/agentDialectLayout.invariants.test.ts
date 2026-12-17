import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { documentEquals } from '../../../src/model/document';
import type { CrystalDocument } from '../../../src/model/types';
import { parse } from '../../../src/text/parse';
import { print } from '../../../src/text/print';
import { PROPERTY_TIMEOUT_MS } from './_arbitraries';

// Layout frames, sized children and component instances, written as v1 text: the shapes
// the agent dialect spells with CSS values, size keywords and instance attributes.

const option = <T>(arb: fc.Arbitrary<T>) => fc.option(arb, { nil: undefined });
const attr = (name: string, value: unknown) =>
  value === undefined
    ? ''
    : ` ${name}=${typeof value === 'string' ? JSON.stringify(value) : `{${JSON.stringify(value)}}`}`;

const length = fc.constantFrom(0, 4, 8, 16, 2.5);
const sizing = option(fc.constantFrom('fixed', 'hug', 'fill'));

const layoutArb = fc.record({
  layout: fc.constantFrom('row', 'column'),
  padding: fc.oneof(length, fc.tuple(length, length, length, length)),
  gap: length,
  wrap: fc.boolean(),
  wrapGap: option(length),
  justify: option(fc.constantFrom('center', 'end')),
  align: option(fc.constantFrom('center', 'end')),
  distribute: option(fc.constantFrom('between', 'around', 'evenly')),
  wSizing: option(fc.constantFrom('fixed', 'hug')),
  hSizing: option(fc.constantFrom('fixed', 'hug')),
});

type ValueOf<A> = A extends fc.Arbitrary<infer T> ? T : never;

function layoutText(layout: ValueOf<typeof layoutArb> | undefined) {
  if (!layout) return '';
  return (
    attr('layout', layout.layout) +
    attr('padding', layout.padding) +
    attr('gap', layout.gap) +
    (layout.wrap ? attr('wrap', true) : '') +
    attr('wrapGap', layout.wrapGap) +
    attr('justify', layout.justify) +
    attr('align', layout.align) +
    attr('distribute', layout.distribute) +
    attr('wSizing', layout.wSizing) +
    attr('hSizing', layout.hSizing)
  );
}

const override = (layer: string, text: string) =>
  `{"layerPath":["${layer}"],"property":{"kind":"text-field","field":"content"},"value":{"kind":"value","value":"${text}"}}`;

const childArb = fc.record({
  kind: fc.constantFrom('rect', 'text', 'frame', 'instance'),
  sizeW: sizing,
  sizeH: sizing,
  absolute: fc.boolean(),
  autoResize: option(fc.constantFrom('fixed', 'auto-height', 'auto-width')),
  layout: option(layoutArb),
  instanceOf: fc.constantFrom('tag-v', 'tag'),
  props: option(fc.record({ pShow: fc.boolean() })),
  overrides: fc.array(
    fc.tuple(
      fc.constantFrom('label', 'hint', 'missing'),
      fc.constantFrom('A', 'B'),
    ),
    { maxLength: 3 },
  ),
  w: fc.integer({ min: 0, max: 200 }),
});

function childText(child: ValueOf<typeof childArb>, index: number) {
  const geometry = ` x={${index * 10}} y={5} w={${child.w}} h={20}`;
  const item =
    attr('sizeW', child.sizeW) +
    attr('sizeH', child.sizeH) +
    (child.absolute ? attr('absolute', true) : '');
  const id = `c${index}`;
  switch (child.kind) {
    case 'rect':
      return `<Rect id="${id}"${geometry}${item} />`;
    case 'text':
      return `<Text id="${id}"${geometry}${item}${attr('autoResize', child.autoResize)}>Hi</Text>`;
    case 'frame':
      return `<Frame id="${id}"${geometry}${layoutText(child.layout)}${item} />`;
    default: {
      const overrides = child.overrides.map(([layer, text]) =>
        override(layer, text),
      );
      return (
        `<Instance id="${id}"${geometry} of="tag-v" ofSet="tag"${item}` +
        (child.props ? attr('props', child.props) : '') +
        (overrides.length > 0 ? ` overrides={[${overrides.join(',')}]}` : '') +
        ' />'
      );
    }
  }
}

const documentTextArb = fc
  .record({
    root: option(layoutArb),
    children: fc.array(childArb, { minLength: 1, maxLength: 4 }),
    variants: fc.constantFrom(1, 2),
  })
  .map(
    ({ root, children, variants }) => `<Crystal version="1" baseFontSize={16}>
  <Page id="p" name="Page">
    <Frame id="root" x={0} y={0} w={300} h={100}${layoutText(root)}>
      ${children.map(childText).join('\n      ')}
    </Frame>
  </Page>
  <Page id="lib" name="Components" role="library">
    <ComponentSet id="tag" name="Tag" x={0} y={0} w={80} h={30} defaultVariant="tag-v" axes={[]} propDefs={[{"id":"pShow","name":"showIcon","type":"boolean","defaultValue":true}]}>
      <Variant id="tag-v" name="Tag" x={0} y={0} w={80} h={30} variant={{}}>
        <Text id="tag-label" layer="label" x={0} y={0} w={60} h={30}>Tag</Text>
        <Text id="tag-hint" layer="hint" x={60} y={0} w={20} h={30}>?</Text>
      </Variant>
      ${variants === 2 ? '<Variant id="tag-w" x={0} y={40} w={80} h={30} variant={{}} />' : ''}
    </ComponentSet>
  </Page>
</Crystal>`,
  );

const documentArb: fc.Arbitrary<CrystalDocument> = documentTextArb
  .map((text) => parse(text, { mode: 'strict' }))
  .filter((result) => result.diagnostics.length === 0)
  .map((result) => result.doc);

// P1: what the agent syntax prints, the dialect reads back against its source as the same
// document, without a diagnostic, and prints the same text again.
it.prop([documentArb], { numRuns: 200 })(
  'the agent view of layouts, sizes and instances reads back as no change',
  (doc) => {
    const text = print(doc, { agentSyntax: 'css' });
    const back = parse(text, {
      mode: 'strict',
      dialect: 'agent',
      sourceDocuments: [doc],
    });
    expect(back.diagnostics).toEqual([]);
    expect(documentEquals(back.doc, doc)).toBe(true);
    expect(print(back.doc, { agentSyntax: 'css' })).toBe(text);
  },
  PROPERTY_TIMEOUT_MS,
);

// P2: the dialect is additive on these shapes too.
it.prop([documentArb], { numRuns: 100 })(
  'their canonical text means the same read through the dialect',
  (doc) => {
    const text = print(doc);
    const v1 = parse(text, { mode: 'strict' });
    const agent = parse(text, { mode: 'strict', dialect: 'agent' });
    expect(agent.diagnostics).toEqual(v1.diagnostics);
    expect(documentEquals(agent.doc, v1.doc)).toBe(true);
  },
  PROPERTY_TIMEOUT_MS,
);

// P3: a CSS padding or gap lowers to what its JSON form means.
it.prop(
  [
    fc.array(fc.integer({ min: -20, max: 40 }), { minLength: 1, maxLength: 4 }),
    fc.constantFrom('row', 'column'),
    fc.tuple(fc.integer({ min: 0, max: 40 }), fc.integer({ min: 0, max: 40 })),
    fc.boolean(),
  ],
  { numRuns: 200 },
)(
  'CSS padding and gap lower to their v1 values',
  (sides, layout, [first, second], px) => {
    const unit = px ? 'px' : '';
    const [top, right = top, bottom = top, left = right] = sides;
    const css = parse(
      `<Frame id="f" x={0} y={0} w={1} h={1} layout="${layout}" wrap={true} padding="${sides.map((side) => `${side}${unit}`).join(' ')}" gap="${first}${unit} ${second}" />`,
      {
        mode: 'strict',
        dialect: 'agent',
        fragment: { pageId: 'p', parentId: null },
      },
    );
    const rowGap = layout === 'row' ? second : first;
    const wrapGap = layout === 'row' ? first : second;
    const json = parse(
      `<Frame id="f" x={0} y={0} w={1} h={1} layout="${layout}" wrap={true} padding={${JSON.stringify([top, right, bottom, left])}} gap={${rowGap}} wrapGap={${wrapGap}} />`,
      { mode: 'strict', fragment: { pageId: 'p', parentId: null } },
    );
    expect(css.diagnostics).toEqual([]);
    // The JSON form keeps a uniform padding as an array; the model compares by meaning.
    const { padding: cssPadding, ...cssRest } = css.doc.nodes.get('f')!.attrs;
    const { padding: jsonPadding, ...jsonRest } =
      json.doc.nodes.get('f')!.attrs;
    expect(cssRest).toEqual(jsonRest);
    expect(
      typeof cssPadding === 'number'
        ? [cssPadding, cssPadding, cssPadding, cssPadding]
        : cssPadding,
    ).toEqual(jsonPadding);
  },
);

// P5: a CSS-like value never throws; it reads or is refused with what was expected.
it.prop(
  [
    fc.constantFrom('padding', 'gap', 'justify', 'align', 'w', 'h'),
    fc.stringMatching(/^[-0-9a-z .%]{0,16}$/),
  ],
  { numRuns: 300 },
)('fuzzed layout and size values never throw', (name, value) => {
  const result = parse(
    `<Frame id="f" x={0} y={0} w={1} h={1} layout="row" ${name}="${value}" />`,
    {
      mode: 'lenient',
      dialect: 'agent',
      fragment: { pageId: 'p', parentId: null },
    },
  );
  for (const diagnostic of result.diagnostics)
    if (diagnostic.attr === name && diagnostic.code === 'invalid-attr')
      expect(typeof diagnostic.message).toBe('string');
  expect(result.doc.nodes.has('f')).toBe(true);
});
