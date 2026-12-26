import { describe, expect, it } from 'vitest';
import {
  ATTR_SPECS,
  parse,
  print,
  type CrystalAttrValue,
  type CrystalDocument,
} from '@repo/crystal-format';
import { check } from '../src/check';
import { designState } from '../src/design';
import { NOT_THE_DESIGN, storedAttrs } from '../src/details';
import { retargetContract } from '../src/contract';
import { looksOf, notCarried } from '../src/look';
import { agreedOn } from './_shown';

const component = (id: string, x: number) =>
  `<ComponentSet id="${id}" name="${id}" x={${x}} y={900} w={500} h={160} axes={[{"id":"size","name":"Size","values":["S","L"],"defaultValue":"S"}]} defaultVariant="${id}-1" propDefs={[{"id":"label","name":"Label","type":"text","defaultValue":"Go"},{"id":"on","name":"On","type":"boolean","defaultValue":true}]}>
    <Variant id="${id}-1" name="S" x={10} y={10} w={200} h={100} fill="#ffffff" variant={{"size":"S"}}>
      <Frame id="${id}-button" name="Button" layer="${id}-button" x={8} y={40} w={90} h={30} fill="#5b3df5" radius={6}>
        <Text id="${id}-label" name="Label" layer="${id}-label" x={8} y={4} w={70} h={20} fill="#ffffff" propRefs={{"characters":"label"}}><span family="Inter" size={14}>Go</span></Text>
      </Frame>
    </Variant>
    <Variant id="${id}-2" name="L" x={250} y={10} w={240} h={120} fill="#ffffff" variant={{"size":"L"}}></Variant>
  </ComponentSet>`;
const design = `<Crystal version="1">
<Tokens id="code" name="Code">
  color.line: color = "#d0d0d0"
  size.space: dimension = "12px"
  size.wide: dimension = "300px"
  size.part: number = "0.5"
</Tokens>
<Tokens id="file" name="Of the file">
  color.other: color = "#123456"
</Tokens>
<Page id="page" name="Page">
  ${component('card', 0)}
  ${component('tile', 700)}
  <Frame id="root" name="Root" x={0} y={0} w={900} h={700} fill="#eeeeee">
    <Frame id="box" name="Box" x={0} y={0} w={400} h={200} fill="#dddddd" radius={8} stroke="#cccccc" strokeWidth={2} layout="row" gap={10} padding={10} wrap>
      <Rect id="one" name="One" x={10} y={10} w={50} h={50} fill="#111111" />
      <Rect id="two" name="Two" x={70} y={10} w={50} h={50} fill="#222222" />
    </Frame>
    <Frame id="fine" name="Fine" x={0} y={210} w={100} h={50} fill="#dedede" stroke="{color.line}" strokeWidth={2} opacity="{size.part}" radius={[1,2,3,4]} />
    <Text id="words" name="Words" x={0} y={300} w={200} h={40} fill="#333333"><p><span family="Inter" size={20}>All the words</span></p></Text>
    <Text id="mixed" name="Mixed" x={0} y={350} w={200} h={40} fill="#333333"><p><span family="Inter" size={21}>Some </span><span family="Inter" size={21} style="italic">words</span></p></Text>
    <Image id="pic" name="Pic" x={500} y={0} w={50} h={50} src="a.png" fit="tile" tileScale={1} />
    <Line id="line" name="Line" x={500} y={60} w={50} h={0} stroke="#ff0000" strokeWidth={1} points={[[0,0],[50,0]]} />
    <Star id="star" name="Star" x={500} y={80} w={50} h={50} fill="#444444" sides={5} innerRatio={0.4} />
    <Path id="path" name="Path" x={500} y={140} w={20} h={20} fill="#555555" subPaths={[{"closed":true,"vertices":[{"x":0,"y":0},{"x":20,"y":0},{"x":20,"y":20}]}]} />
    <Instance id="shown" name="Card 1" x={600} y={0} w={200} h={100} of="card-1" ofSet="card" props={{"label":"One"}} />
  </Frame>
</Page></Crystal>`;
const parsed = parse(design, { mode: 'strict' });
const { frame, contract } = agreedOn(print(parsed.doc));

type Value = CrystalAttrValue | undefined;
const withAttrs = (
  id: string,
  patch: Record<string, Value>,
): CrystalDocument => {
  const node = parsed.doc.nodes.get(id)!;
  const attrs = Object.fromEntries(
    Object.entries({ ...node.attrs, ...patch }).filter(
      ([, v]) => v !== undefined,
    ),
  ) as typeof node.attrs;
  return {
    ...parsed.doc,
    nodes: new Map(parsed.doc.nodes).set(id, { ...node, attrs }),
  };
};
/** What is said of a design: the differences it compares, and the rest. */
function saidOf(text: string) {
  const { ok, diagnostics } = parse(text, { mode: 'strict' });
  expect(diagnostics.map((d) => d.message)).toEqual([]);
  expect(ok).toBe(true);
  const report = check(contract, designState(text, contract), frame, new Map());
  return {
    compared: report.violations.map((i) => `${i.node}.${i.attr}`),
    listed: report.notCarried.map((n) => `${n.name}: ${n.what}`),
  };
}
const saidWith = (id: string, patch: Record<string, Value>) =>
  saidOf(print(withAttrs(id, patch)));
const saidIn = (from: string | RegExp, to: string) => {
  const text = design.replace(from, to);
  expect(text).not.toBe(design);
  return saidOf(text);
};

/** For every attribute the format has: a layer that can carry it and another value for it. */
const ANOTHER: Record<string, [layer: string, value: Value]> = {
  x: ['words', 90],
  y: ['words', 320],
  w: ['box', 420],
  h: ['box', 220],
  rotation: ['one', 15],
  skew: ['one', 10],
  flipH: ['one', true],
  opacity: ['one', 0.5],
  visible: ['one', false],
  locked: ['one', true],
  blend: ['one', 'multiply'],
  fill: ['one', '#ff0000'],
  stroke: ['one', '#ff0000'],
  strokeWidth: ['box', 5],
  strokeAlign: ['box', 'inside'],
  effects: ['one', [{ type: 'blur', radius: 4, visible: true }]],
  radius: ['box', 20],
  smoothing: ['box', 0.6],
  clip: ['box', false],
  layout: ['box', 'column'],
  justify: ['box', 'center'],
  align: ['box', 'end'],
  distribute: ['box', 'between'],
  padding: ['box', [10, 10, 10, 44]],
  gap: ['box', 33],
  reverseZ: ['box', true],
  wrap: ['box', false],
  wrapAlign: ['box', 'space-between'],
  wrapGap: ['box', 7],
  wrapTracks: ['box', 'equal'],
  strokeInLayout: ['box', false],
  wSizing: ['box', 'fixed'],
  hSizing: ['box', 'fixed'],
  sizeW: ['one', 'fill'],
  sizeH: ['one', 'fill'],
  absolute: ['one', true],
  minW: ['one', 10],
  maxW: ['one', 90],
  minH: ['one', 10],
  maxH: ['one', 90],
  wrapBasis: ['one', 45],
  hConstraint: ['words', 'center'],
  vConstraint: ['words', 'center'],
  grids: ['box', [{ type: 'columns', visible: true, count: 3 }]],
  autoResize: ['words', 'auto-height'],
  vAlign: ['words', 'bottom'],
  truncate: ['words', 'ending'],
  maxLines: ['words', 2],
  leadingTrim: ['words', 'cap-height'],
  hangingPunct: ['words', true],
  hangingList: ['words', true],
  points: [
    'line',
    [
      [0, 0],
      [50, 20],
    ],
  ],
  startHead: ['line', 'arrow'],
  endHead: ['line', 'arrow'],
  src: ['pic', 'b.png'],
  fit: ['pic', 'cover'],
  adjustments: ['pic', { exposure: 0.5 }],
  crop: ['pic', [1, 0, 0.5, 0, 1, 0]],
  tileScale: ['pic', 2],
  subPaths: [
    'path',
    [
      {
        closed: true,
        vertices: [
          { x: 0, y: 0 },
          { x: 20, y: 0 },
          { x: 10, y: 20 },
        ],
      },
    ],
  ],
  fillRule: ['path', 'evenodd'],
  sides: ['star', 7],
  innerRatio: ['star', 0.7],
  exports: ['one', [{ format: 'png', scale: 2, suffix: '' }]],
  defaultVariant: ['card', 'card-2'],
  axes: [
    'card',
    [{ id: 'size', name: 'Size', values: ['S', 'L', 'XL'], defaultValue: 'S' }],
  ],
  variant: ['card-1', { size: 'L' }],
  layer: ['card-button', 'renamed'],
  of: ['shown', 'tile-1'],
  ofSet: ['shown', 'tile'],
  interactiveVariants: ['shown', true],
  overrides: [
    'shown',
    [
      {
        layerPath: ['card-button'],
        property: {
          kind: 'component-field',
          component: 'appearance',
          path: ['visible'],
        },
        value: { kind: 'value', value: false },
      },
    ],
  ],
  propDefs: [
    'card',
    [{ id: 'label', name: 'Label', type: 'text', defaultValue: 'Start' }],
  ],
  propRefs: ['card-button', { visible: 'on' }],
  props: ['shown', { label: 'One', on: false }],
  bind: ['one', { 'appearance:opacity': { source: '{size.part}' } }],
  behavior: [
    'one',
    [{ id: 'b', kind: 'hover', title: 'Fade', enabled: true, css: '& {}' }],
  ],
  themes: ['one', { group: 'dark' }],
};

describe('a change of any attribute the format has', () => {
  it.each(ATTR_SPECS.map((spec) => spec.attr as string))(
    '%s is heard of',
    (attr) => {
      const [layer, value] = ANOTHER[attr] ?? [];
      // an attribute that is new here: say on which layer it is and give it another value
      if (!layer) throw new Error(`no other value of "${attr}" to try`);
      // a value that is the attribute's default would prove nothing
      const node = (doc: CrystalDocument) => storedAttrs(doc.nodes.get(layer)!);
      expect(node(withAttrs(layer, { [attr]: value }))).not.toEqual(
        node(parsed.doc),
      );
      const { compared, listed } = saidWith(layer, { [attr]: value });
      if (attr in NOT_THE_DESIGN) expect([...compared, ...listed]).toEqual([]);
      else expect([...compared, ...listed]).not.toEqual([]);
      // in words, not as a hash or nothing
      for (const what of listed) expect(what).toMatch(/^[\w ]+: [a-z][^{}]+$/);
    },
  );

  it('is excused only for attributes that there are, with a reason', () => {
    const known = new Set<string>(ATTR_SPECS.map((spec) => spec.attr));
    for (const [attr, why] of Object.entries(NOT_THE_DESIGN)) {
      expect(known).toContain(attr);
      expect(why.length).toBeGreaterThan(20);
    }
  });

  it('says nothing of the design as it was agreed on', () => {
    expect(saidOf(design)).toEqual({ compared: [], listed: [] });
  });
});

describe('the word for a fill', () => {
  const gradient = [
    {
      paint: {
        type: 'linear-gradient',
        stops: [
          { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
          { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
        ],
        angle: 0,
      },
      opacity: 1,
      visible: true,
      referenceId: 'fill',
    },
  ] as unknown as CrystalAttrValue;

  it.each<[string, string, Value, string]>([
    ['one', 'a box', gradient, 'the fill is'],
    ['words', 'a text', gradient, 'the text colour is'],
    ['one', 'a box', [], 'the fill was removed'],
    ['one', 'a box', undefined, 'the fill changed'],
    ['words', 'a text', [], 'the text colour was removed'],
  ])('on %s is that of %s', (layer, _, fill, said) => {
    const { listed } = saidWith(layer, { fill });
    expect(listed).toHaveLength(1);
    expect(listed[0]).toContain(`: ${said}`);
  });
});

describe('a border of one colour', () => {
  it.each<[string, Record<string, Value>]>([
    ['another colour', { stroke: '#ff0000' }],
    ['some of it let through', { stroke: '#cccccc80' }],
    ['another width', { strokeWidth: 3 }],
  ])('is said to change with %s', (_, patch) => {
    expect(saidWith('box', patch)).toEqual({
      compared: [],
      listed: ['Box: the border changed'],
    });
  });

  it('is the same however the colour is written', () => {
    for (const stroke of ['#CCCCCC', '#ccccccff'])
      expect(saidWith('box', { stroke }).listed).toEqual([]);
  });
});

describe('a change of how a text is set', () => {
  it.each([
    ['style="italic"', 'Words: its italics changed'],
    ['lineHeight={30}', 'Words: its line height changed'],
    ['letterSpacing={2}', 'Words: its letter spacing changed'],
    ['decoration="underline"', 'Words: its underline or strikethrough changed'],
    ['case="upper"', 'Words: its letter case changed'],
    ['link="https://a.b"', 'Words: its link changed'],
  ])('%s', (attr, what) => {
    expect(saidIn('size={20}>All', `size={20} ${attr}>All`)).toEqual({
      compared: [],
      listed: [what],
    });
  });

  it('of a paragraph', () => {
    expect(
      saidIn(
        '<p><span family="Inter" size={20}',
        '<p align="center"><span family="Inter" size={20}',
      ).listed,
    ).toEqual(['Words: its text alignment changed']);
  });

  it('of other words in it', () => {
    const { listed } = saidIn(
      />Some <\/span>(<span[^>]*>)words</,
      '>So</span>$1me words<',
    );
    expect(listed).toEqual(['Mixed: its styling of parts of the text changed']);
  });

  it('is not one when only the words change', () => {
    expect(saidIn('>words<', '>sentences here<')).toEqual({
      compared: ['mixed.text'],
      listed: [],
    });
  });

  it('is noticed for a mark nobody here knows', () => {
    const { doc } = parsed;
    const node = doc.nodes.get('words')!;
    const glowing = JSON.parse(
      JSON.stringify(node.text).replace(
        '"marks":[',
        '"marks":[{"type":"glow","attrs":{"value":3}},',
      ),
    ) as typeof node.text;
    const layers = looksOf({
      ...doc,
      nodes: new Map(doc.nodes).set('words', { ...node, text: glowing }),
    });
    const report = check(
      contract,
      { ...designState(design, contract), layers },
      frame,
      new Map(),
    );
    expect(report.notCarried).toEqual([
      {
        node: 'words',
        name: 'Words',
        what: 'its glow changed',
        unseen: true,
      },
    ]);
  });
});

describe('a size', () => {
  const grown = (attrs: string, id = 'box') => {
    const text = design.replace(
      `<Frame id="fine"`,
      `${attrs}\n    <Frame id="fine"`,
    );
    const agreed = agreedOn(text);
    const doc = parse(text, { mode: 'strict' }).doc;
    const node = doc.nodes.get(id)!;
    const wider = {
      ...doc,
      nodes: new Map(doc.nodes).set(id, {
        ...node,
        attrs: { ...node.attrs, w: 333 },
      }),
    };
    return notCarried(
      // what is said here, whether or not it is compared too
      { ...agreed.contract, assertions: {} },
      designState(print(wider), agreed.contract),
    ).map((n) => n.what);
  };

  it.each([
    [
      'a frame that hugs what is in it',
      '<Frame id="hug" name="Hug" x={0} y={400} w={90} h={30} layout="row" gap={0} padding={0} />',
      'hug',
    ],
    [
      'a text as wide as its words',
      '<Text id="free" name="Free" x={0} y={400} w={90} h={30}><p><span family="Inter" size={20}>Free</span></p></Text>',
      'free',
    ],
  ])('of %s follows its content', (_, layer, id) => {
    expect(grown(layer, id)).toEqual([]);
  });

  it.each([
    [
      'a frame of its own width',
      '<Frame id="set" name="Set" x={0} y={400} w={90} h={30} layout="row" gap={0} padding={0} wSizing="fixed" />',
      'set',
    ],
    [
      'a text box',
      '<Text id="tall" name="Tall" x={0} y={400} w={90} h={30} autoResize="auto-height"><p><span family="Inter" size={20}>Tall</span></p></Text>',
      'tall',
    ],
  ])('of %s is the design', (_, layer, id) => {
    expect(grown(layer, id)).toEqual(['the width changed from 90 to 333']);
  });
});

describe('a change in one card', () => {
  const property = (component: string, ...path: string[]) => ({
    kind: 'component-field',
    component,
    path,
  });
  const over = (layerPath: string[], prop: object, value: CrystalAttrValue) =>
    ({
      layerPath,
      property: prop,
      value: { kind: 'value', value },
    }) as CrystalAttrValue;
  const green = { type: 'solid', color: { r: 0, g: 1, b: 0, a: 1 } };
  const paint = {
    kind: 'collection-item-field',
    component: 'fills',
    itemId: 'fill',
    field: 'paint',
  };
  const corner = { kind: 'uniform', value: 3 };
  const flex = (...path: string[]) =>
    property('children', 'flexLayout', ...path);

  it('names the layer and all that is different in it', () => {
    expect(
      saidWith('shown', {
        overrides: [
          over(['card-button'], paint, green),
          over(
            ['card-button'],
            property('cornerRadius', 'cornerRadius'),
            corner,
          ),
          over(
            ['card-button', 'card-label'],
            { kind: 'text-field', field: 'fontSize' },
            18,
          ),
          over([], property('appearance', 'opacity'), 0.5),
        ],
      }),
    ).toEqual({
      compared: [],
      listed: [
        'Card 1: in this instance, Button: the fill and the corner radius changed',
        'Card 1: in this instance, Label: the text size changed',
        'Card 1: its opacity changed',
      ],
    });
  });

  /** What the canvas can give a layer in one instance, by where it keeps it. */
  it.each<[string, object, CrystalAttrValue]>([
    ['position', property('transform', 'x'), 4],
    ['width', property('transform', 'width'), 120],
    ['height', property('transform', 'height'), 40],
    ['rotation', property('transform', 'rotation'), 5],
    ['skew', property('transform', 'skew'), 5],
    ['horizontal flip', property('transform', 'flipHorizontal'), true],
    ['visibility', property('appearance', 'visible'), false],
    ['blend mode', property('appearance', 'blendMode'), 'multiply'],
    ['fill', paint, green],
    ['fill', property('fills', 'fills'), []],
    ['border', { ...paint, component: 'strokes' }, green],
    ['border', property('strokes', 'strokes'), []],
    ['shadow or blur', property('effects', 'effects'), []],
    ['corner smoothing', property('cornerSmoothing', 'cornerSmoothing'), 0.6],
    ['clipping', property('children', 'clipContent'), true],
    ['layout', property('children', 'flexLayout'), { mode: 'flex' }],
    ['layout', flex('direction'), 'vertical'],
    ['width sizing', flex('sizing', 'horizontal'), 'hug'],
    ['height sizing', flex('sizing', 'vertical'), 'hug'],
    ['alignment', flex('alignment', 'horizontal'), 'center'],
    ['spacing between its layers', flex('distribution', 'mode'), 'between'],
    ['gap', flex('distribution', 'gap'), 12],
    ['wrapping', flex('wrap'), true],
    [
      'alignment of its wrapped lines',
      flex('counterAxis', 'mode'),
      'space-between',
    ],
    ['gap between its wrapped lines', flex('counterAxis', 'gap'), 4],
    ['stacking order', flex('stacking'), 'first-on-top'],
    ['top padding', flex('padding', 'top'), 12],
    ['left padding', flex('padding', 'left'), 12],
    ['room for its border', flex('strokesIncludedInLayout'), false],
    ['width sizing', property('layoutChild', 'sizing', 'horizontal'), 'fill'],
    ['height sizing', property('layoutChild', 'sizing', 'vertical'), 'fill'],
    [
      'minimum width',
      property('layoutChild', 'bounds', 'horizontal', 'min'),
      1,
    ],
    [
      'maximum width',
      property('layoutChild', 'bounds', 'horizontal', 'max'),
      9,
    ],
    ['minimum height', property('layoutChild', 'bounds', 'vertical', 'min'), 1],
    ['maximum height', property('layoutChild', 'bounds', 'vertical', 'max'), 9],
    ['sizing', property('layoutChild', 'sizing'), { horizontal: 'fill' }],
    ['smallest and largest size', property('layoutChild', 'bounds'), {}],
    [
      'place outside the layout',
      property('layoutChild', 'participation'),
      'absolute',
    ],
    ['width when it wraps', property('layoutChild', 'wrapBasis'), 30],
    ['horizontal constraint', property('constraints', 'horizontal'), 'center'],
    ['vertical constraint', property('constraints', 'vertical'), 'center'],
    ['line end', property('endpoints', 'end'), 'arrow'],
    ['image crop', property('image', 'cropTransform'), [1, 0, 0, 0, 1, 0]],
    ['number of sides', property('radialShape', 'pointCount'), 7],
    ['token theme', property('themeOverrides', 'overrides'), { a: 'dark' }],
  ])('says that the %s is another: %j', (what, prop, value) => {
    expect(
      saidWith('shown', { overrides: [over(['card-button'], prop, value)] }),
    ).toEqual({
      compared: [],
      listed: [`Card 1: in this instance, Button: the ${what} changed`],
    });
  });

  it('calls the fill of a text the colour of the text', () => {
    const label = ['card-button', 'card-label'];
    for (const prop of [
      paint,
      property('fills', 'fills'),
      { kind: 'text-field', field: 'fills' },
    ])
      expect(
        saidWith('shown', { overrides: [over(label, prop, [])] }).listed,
      ).toEqual(['Card 1: in this instance, Label: the text colour changed']);
  });

  it('says of the space in the card itself what it is', () => {
    expect(
      saidWith('shown', {
        overrides: [
          over([], flex('direction'), 'vertical'),
          over([], flex('distribution', 'gap'), 12),
          over([], flex('padding', 'top'), 12),
        ],
      }).listed,
    ).toEqual(['Card 1: its layout, its gap and its top padding changed']);
  });

  it('is not one when the file lists the same in another order', () => {
    const sides = ['top', 'left'].map((side) =>
      over(['card-button'], property('borderSides', side, 'width'), 3),
    );
    const agreed = agreedOn(print(withAttrs('shown', { overrides: sides })));
    const other = withAttrs('shown', { overrides: [...sides].reverse() });
    const layers = looksOf(other);
    expect(
      notCarried(agreed.contract, {
        ...designState(design, agreed.contract),
        layers,
      }),
    ).toEqual([]);
  });

  it('is not one when the layer is only locked or named', () => {
    expect(
      saidWith('shown', {
        overrides: [
          over(['card-button'], property('appearance', 'locked'), true),
          over(['card-button'], { kind: 'node-field', field: 'name' }, 'Buy'),
        ],
      }).listed,
    ).toEqual([]);
  });
});

describe('a value taken from a token', () => {
  it('is not said to change when the token does', () => {
    // the canvas stores what the token came to beside the binding
    const text = print(
      withAttrs('fine', {
        opacity: 0.7,
        stroke: JSON.parse(
          JSON.stringify(parsed.doc.nodes.get('fine')!.attrs.stroke).replace(
            /"color":\{[^}]*\}/,
            '"color":{"r":1,"g":0,"b":0,"a":1}',
          ),
        ) as CrystalAttrValue,
      }),
    );
    expect(text).not.toBe(print(parsed.doc));
    expect(saidOf(text)).toEqual({ compared: [], listed: [] });
  });

  it('is not said to change when it is stored as a colour beside the token', () => {
    const stored = (color: string, token: string) =>
      looksOf(
        withAttrs('one', {
          fill: color,
          stroke: color,
          bind: Object.fromEntries(
            ['fill:fill:paint', 'stroke:stroke:paint'].map((key) => [
              key,
              { source: `{${token}}` },
            ]),
          ),
        }),
      ).one!.details;
    const agreed = stored('#d0d0d0', 'color.line');
    expect(stored('#e0e0e0', 'color.line')).toEqual(agreed);
    const other = stored('#d0d0d0', 'color.other');
    expect(other.fill).not.toBe(agreed.fill);
    expect(other.stroke).not.toBe(agreed.stroke);
  });

  it('is when it is taken from another one, or from none', () => {
    expect(saidIn('opacity="{size.part}"', 'opacity={0.5}').listed).toEqual([
      'Fine: its opacity changed',
    ]);
    expect(
      saidIn('stroke="{color.line}"', 'stroke="{color.other}"').listed,
    ).toEqual(['Fine: the border changed']);
  });
});

describe('a layer that a value names', () => {
  const naming = (id: string) =>
    looksOf(
      withAttrs('box', {
        behavior: [
          {
            id: 'b',
            kind: 'hover',
            title: 'Fade',
            enabled: true,
            css: '& {}',
            nodeRefs: { it: id },
          },
        ],
      }),
    );
  const saidOfCopy = (id: string) => {
    // on the copy, `one` is `copy`
    const agreed = retargetContract(
      { ...contract, layers: naming('one') },
      (layer) => (layer === 'one' ? 'copy' : layer),
    );
    const { box } = naming(id);
    return notCarried(agreed, {
      ...designState(design, contract),
      layers: { ...agreed.layers, box: { ...agreed.layers.box!, ...box } },
    }).map((n) => n.what);
  };

  it('may still be the one of the page on a copy, or the copy of it', () => {
    expect(saidOfCopy('one')).toEqual([]);
    expect(saidOfCopy('copy')).toEqual([]);
  });

  it('is a change when it is another', () => {
    expect(saidOfCopy('two')).toEqual(['its behaviour changed']);
  });
});

describe('a token', () => {
  it.each([
    [
      'added',
      'size.space: dimension = "12px"',
      'size.space: dimension = "12px"\n  size.more: dimension = "1px"',
      'size.more: the token was added',
    ],
    [
      'changed',
      'color.line: color = "#d0d0d0"',
      'color.line: color = "#ff0000"',
      'color.line: the token was changed',
    ],
    [
      'deleted',
      '  size.wide: dimension = "300px"\n',
      '',
      'size.wide: the token was deleted',
    ],
  ])('that was %s is listed', (_, from, to, what) => {
    expect(saidIn(from, to)).toEqual({ compared: [], listed: [what] });
  });

  it('of a set that came later is no part of the design until a layer uses it', () => {
    expect(
      saidIn(
        '<Page ',
        '<Tokens id="new" name="Another project">\n  color.new: color = "#ffffff"\n</Tokens>\n<Page ',
      ).listed,
    ).toEqual([]);
  });
});
