import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { documentEquals } from '../../../src/model/document';
import type { CrystalDocument } from '../../../src/model/types';
import { parse } from '../../../src/text/parse';
import { print } from '../../../src/text/print';
import { PROPERTY_TIMEOUT_MS } from './_arbitraries';

// Every attribute a Token can drive, on every place a layout treats differently: what the
// agent reads as `h='{size.row}'` must read back with its binding and its resolved value.

const TRANSFORM = ['x', 'y', 'width', 'height', 'rotation'].map(
  (field) => `transform:${field}`,
);
const LIMITS = ['minWidth', 'maxWidth', 'minHeight', 'maxHeight'].map(
  (field) => `transform:${field}`,
);
const APPEARANCE = ['appearance:opacity', 'appearance-visibility'];
const PADDING = ['Top', 'Right', 'Bottom', 'Left'].map(
  (side) => `layout:padding${side}`,
);
const CORNERS = ['all', 'topLeft', 'topRight', 'bottomRight', 'bottomLeft'].map(
  (corner) => `cornerRadius:${corner}`,
);
const PAINTS = [
  'fill:f1:paint',
  'fill:f1:opacity',
  'stroke:s1:paint',
  'stroke:s1:width',
  'stroke:s1:opacity',
  'effect:e1:color',
  'effect:e1:radius',
];
const TEXT = [
  'fontSize',
  'fontFamily',
  'fontWeight',
  'lineHeight',
  'letterSpacing',
  'paragraphSpacing',
  'paragraphIndent',
  'textCase',
  'textDecoration',
].map((field) => `text:${field}`);

const KEYS = {
  Rect: [...TRANSFORM, ...LIMITS, ...APPEARANCE, ...CORNERS, ...PAINTS],
  Path: [...TRANSFORM, ...LIMITS, ...APPEARANCE, ...PAINTS],
  Text: [...TRANSFORM, ...LIMITS, ...APPEARANCE, ...TEXT],
  Group: [...TRANSFORM, ...LIMITS, ...APPEARANCE],
  Frame: [
    ...TRANSFORM,
    ...LIMITS,
    ...APPEARANCE,
    ...CORNERS,
    ...PAINTS,
    ...PADDING,
    'layout:gap',
    'layout:counterAxisSpacing',
  ],
} as const;
type Tag = keyof typeof KEYS;

const sourceArb = fc.oneof(
  {
    weight: 4,
    arbitrary: fc
      .constantFrom('{size.a}', '{size.b}')
      .map((source) => ({ source })),
  },
  { weight: 1, arbitrary: fc.constant({ source: '{size.a} * 2' }) },
);
const bindArb = (keys: readonly string[]) =>
  fc
    .uniqueArray(fc.tuple(fc.constantFrom(...keys), sourceArb), {
      selector: ([key]) => key,
      maxLength: 6,
    })
    .map((entries) => Object.fromEntries(entries));

const sizing = fc.constantFrom('', '="fixed"', '="hug"', '="fill"');
/** A Path's drawing as v1 stores it, or as an agent writes it: `d` scaled by a `viewBox`. */
const DRAWINGS = [
  ' subPaths={[{"closed":true,"vertices":[{"x":0,"y":0,"handleIn":null,"handleOut":null,"vertexType":"straight"},{"x":40,"y":0,"handleIn":null,"handleOut":null,"vertexType":"straight"},{"x":40,"y":20,"handleIn":null,"handleOut":null,"vertexType":"straight"}]}]}',
  ' d="M2 2L20 12C20 18 12 20 2 20Z" viewBox="0 0 24 24"',
  ' d="M2 2L20 12C20 18 12 20 2 20Z" viewBox="0 0 24 12" preserveAspectRatio="none"',
];
const FILL =
  ' fill={[{"paint":{"type":"solid","color":{"r":1,"g":0,"b":0,"a":1}},"opacity":1,"visible":true,"referenceId":"f1"}]}';
const STROKE =
  ' stroke={[{"paint":{"type":"solid","color":{"r":0,"g":0,"b":1,"a":1}},"weight":{"kind":"uniform","value":3},"opacity":1,"position":"inside","visible":true,"referenceId":"s1"}]}';

const EFFECTS =
  ' effects={[{"type":"dropShadow","color":{"r":0,"g":0,"b":0,"a":0.5},"offset":{"x":0,"y":2},"radius":4,"spread":0,"visible":true,"referenceId":"e1"}]}';

const nodeArb = fc
  .constantFrom<Tag>('Rect', 'Path', 'Text', 'Group', 'Frame')
  .chain((tag) =>
    fc.record({
      tag: fc.constant(tag),
      bind: bindArb(KEYS[tag]),
      sizeW: sizing,
      sizeH: sizing,
      absolute: fc.boolean(),
      autoResize: fc.constantFrom('', 'fixed', 'auto-height', 'auto-width'),
      drawing: fc.constantFrom(...DRAWINGS),
      layout: fc.constantFrom('', 'row', 'column'),
      radius: fc.constantFrom('', ' radius={4}', ' radius={[1,2,3,4]}'),
      // A value the binding resolved to, or the type default the text leaves out.
      stated: fc.boolean(),
    }),
  );
type NodeSpec = typeof nodeArb extends fc.Arbitrary<infer T> ? T : never;

function nodeText(
  node: NodeSpec,
  index: number,
  size = 'w={43} h={56}',
): string {
  const has = (prefix: string) =>
    Object.keys(node.bind).some((key) => key.startsWith(prefix));
  const layout = node.tag === 'Frame' && node.layout !== '';
  const bind = Object.fromEntries(
    Object.entries(node.bind).filter(
      ([key]) => layout || !key.startsWith('layout:'),
    ),
  );
  const attrs =
    ` x={${index * 10 + 1}} y={7} ${size}` +
    (node.tag === 'Path' ? node.drawing : '') +
    (layout
      ? ` layout="${node.layout}" gap={6} padding={12}${node.stated ? ' wrap={true} wrapGap={9}' : ''}`
      : '') +
    (node.sizeW ? ` sizeW${node.sizeW}` : '') +
    (node.sizeH ? ` sizeH${node.sizeH}` : '') +
    (node.absolute ? ' absolute={true}' : '') +
    (node.tag === 'Text' && node.autoResize
      ? ` autoResize="${node.autoResize}"`
      : '') +
    (node.stated ? ' rotation={15} opacity={0.5} minW={5} maxH={90}' : '') +
    (node.tag === 'Rect' || node.tag === 'Frame' ? node.radius : '') +
    (has('fill:') ? FILL : '') +
    (has('stroke:') ? STROKE : '') +
    (has('effect:') ? EFFECTS : '') +
    (Object.keys(bind).length > 0 ? ` bind={${JSON.stringify(bind)}}` : '');
  if (node.tag === 'Text') return `<Text id="n${index}"${attrs}>Hi</Text>`;
  if (node.tag === 'Group')
    return `<Group id="n${index}"${attrs}><Path id="n${index}-in" x={3} y={4} w={20} h={30}${node.drawing} /></Group>`;
  return `<${node.tag} id="n${index}"${attrs} />`;
}

const documentArb: fc.Arbitrary<CrystalDocument> = fc
  .record({
    parent: fc.constantFrom(
      '',
      ' layout="row" gap={8} padding={8}',
      ' layout="column" gap={8} padding={8} wrap={true}',
    ),
    nodes: fc.array(nodeArb, { minLength: 1, maxLength: 3 }),
  })
  .map(
    ({ parent, nodes }) => `<Crystal version="1" baseFontSize={16}>
  <Page id="p" name="Page">
    <Frame id="root" x={0} y={0} w={300} h={100}${parent}>
      ${nodes.map((node, index) => nodeText(node, index)).join('\n      ')}
    </Frame>
  </Page>
</Crystal>`,
  )
  .map((text) => parse(text, { mode: 'strict', dialect: 'agent' }))
  .map((result) => {
    expect(result.diagnostics).toEqual([]);
    return result.doc;
  });

it.prop([documentArb], { numRuns: 500 })(
  'the agent view of token-bound attributes reads back as no change',
  (doc) => {
    const view = { agentSyntax: 'css', inlineReferences: true } as const;
    const text = print(doc, view);
    const back = parse(text, {
      mode: 'strict',
      dialect: 'agent',
      sourceDocuments: [doc],
    });
    expect(back.diagnostics).toEqual([]);
    expect(print(back.doc)).toBe(print(doc));
    expect(documentEquals(back.doc, doc)).toBe(true);
    expect(print(back.doc, view)).toBe(text);
  },
  PROPERTY_TIMEOUT_MS,
);

const TOKENS: CrystalDocument = parse(
  `<Crystal version="1">
  <Tokens id="base" name="Base">size.a: sizing = "80"
size.b: sizing = "{size.a} / 3"</Tokens>
  <Page id="p" name="Page" />
</Crystal>`,
  { mode: 'strict' },
).doc;
const SIZES = [
  { reference: '{size.a}', value: 80 },
  { reference: '{size.b}', value: 26.6667 },
];

// A size written as a Token reference is the number the Token gives, plus its binding: the
// same drawing, and the same change to write.
it.prop(
  [
    nodeArb,
    fc.record({ w: fc.constantFrom(...SIZES), h: fc.constantFrom(...SIZES) }),
    fc.constantFrom('w', 'h', 'both'),
  ],
  { numRuns: 300 },
)(
  'a w or h written as a Token reference reads as its number, bound',
  (node, size, bound) => {
    const spec = {
      ...node,
      bind: Object.fromEntries(
        Object.entries(node.bind).filter(
          ([key]) => key !== 'transform:width' && key !== 'transform:height',
        ),
      ),
    };
    const written = (asReference: boolean) =>
      parse(
        nodeText(
          spec,
          0,
          (['w', 'h'] as const)
            .map((axis) =>
              asReference && (bound === axis || bound === 'both')
                ? `${axis}="${size[axis].reference}"`
                : `${axis}={${size[axis].value}}`,
            )
            .join(' '),
        ),
        {
          mode: 'strict',
          dialect: 'agent',
          fragment: { pageId: 'p', parentId: null },
          sourceDocuments: [TOKENS],
        },
      );
    const reference = written(true);
    const number = written(false);
    expect(reference.diagnostics).toEqual([]);
    expect(number.diagnostics).toEqual([]);
    const bind = {
      ...(number.doc.nodes.get('n0')!.attrs.bind as object | undefined),
      ...(bound === 'h'
        ? {}
        : { 'transform:width': { source: size.w.reference } }),
      ...(bound === 'w'
        ? {}
        : { 'transform:height': { source: size.h.reference } }),
    };
    const expected = new Map(number.doc.nodes);
    const n0 = expected.get('n0')!;
    expected.set('n0', { ...n0, attrs: { ...n0.attrs, bind } });
    expect(reference.doc.nodes).toEqual(expected);
  },
  PROPERTY_TIMEOUT_MS,
);
