import { beforeAll, describe, expect, it } from 'vitest';
import { parse, print, type CrystalDocument } from '@repo/crystal-format';
import { check } from '../src/check';
import {
  buildContract,
  retargetContract,
  type Contract,
} from '../src/contract';
import { derive } from '../src/derive';
import { designState } from '../src/design';
import { emitCrystal } from '../src/emit';
import { probe } from '../src/probe';
import { planDesignToCode } from '../src/sync';
import { withPart } from './_designEdits';
import { rebuild, render, SOURCES } from './_program';

let contract: Contract;
let design: string;
/** ids of the design by the place its layers have on the page */
let id: Record<'heading' | 'row' | 'card' | 'button' | 'variant', string>;

beforeAll(async () => {
  const map = await probe(SOURCES, rebuild());
  const der = derive(map, SOURCES);
  contract = buildContract(der, 'test', map.baseline.viewport);
  design = emitCrystal(der, { title: 'Live', viewport: map.baseline.viewport });
  const at = (key: string) =>
    Object.entries(contract.nodes).find(([, n]) => n.frameKey === key)![0];
  id = {
    heading: at('root/heading'),
    row: at('root/row'),
    card: at('root/row/card1'),
    button: contract.nodes[at('root/row/card0/button')]!.master!,
    variant: contract.nodes[at('root/row/card0')]!.master!,
  };
});

type Change = (doc: CrystalDocument) => CrystalDocument;
const attrs =
  (layer: () => string, patch: Record<string, unknown>): Change =>
  (doc) => {
    const node = doc.nodes.get(layer())!;
    return {
      ...doc,
      nodes: new Map(doc.nodes).set(node.id, {
        ...node,
        attrs: { ...node.attrs, ...patch } as typeof node.attrs,
      }),
    };
  };
const order =
  (change: (ids: readonly string[]) => string[]): Change =>
  (doc) => {
    const key = `node:${id.row}`;
    return {
      ...doc,
      childOrder: new Map(doc.childOrder).set(
        key,
        change(doc.childOrder.get(key)!),
      ),
    };
  };
const without =
  (layer: () => string): Change =>
  (doc) => {
    const gone = new Set([layer()]);
    for (const n of doc.nodes.values())
      if (n.parentId && gone.has(n.parentId)) gone.add(n.id);
    return {
      ...doc,
      nodes: new Map([...doc.nodes].filter(([k]) => !gone.has(k))),
      childOrder: new Map(
        [...doc.childOrder].map(([k, l]) => [k, l.filter((x) => !gone.has(x))]),
      ),
    };
  };
const withoutToken =
  (path: string): Change =>
  (doc) => ({
    ...doc,
    tokenSets: doc.tokenSets.map((s) => ({
      ...s,
      tokens: s.tokens.filter((t) => t.path !== path),
    })),
  });
const span =
  (from: string, to: string): Change =>
  () => {
    if (!design.includes(from)) throw new Error(`no ${from}`);
    return parse(design.replace(from, to), { mode: 'strict' }).doc;
  };

const reportOf = (change: Change, held = contract) =>
  check(
    held,
    designState(print(change(parse(design, { mode: 'strict' }).doc)), held),
    render(SOURCES),
    SOURCES,
  );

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
];

describe('changes of a design that nothing carries into the code', () => {
  it('says nothing of a design nobody touched', () => {
    expect(reportOf((d) => d).notCarried).toEqual([]);
  });

  const heading = () => id.heading;
  const row = () => id.row;
  const button = () => id.button;
  const variant = () => id.variant;
  it.each<[string, Change, (() => string) | null, RegExp]>([
    // a size that is set stops the row or column from hugging what is in it
    [
      'width of a component',
      attrs(variant, { w: 300, wSizing: 'fixed' }),
      variant,
      /^the width changed from 240 to 300$/,
    ],
    [
      'height of a component',
      attrs(variant, { h: 260, hSizing: 'fixed' }),
      variant,
      /^the height changed from 200 to 260$/,
    ],
    ['a hidden layer', attrs(heading, { visible: false }), heading, /hidden/],
    [
      'opacity',
      attrs(heading, { opacity: 0.5 }),
      heading,
      /^the opacity changed from 1 to 0.5$/,
    ],
    ['a deleted layer', without(heading), heading, /deleted/],
    ['a deleted layer with layers in it', without(row), row, /deleted/],
    [
      'a position',
      attrs(heading, { x: 90 }),
      heading,
      /^its position changed from 40, 0 to 90, 0$/,
    ],
    [
      'a row made a column',
      attrs(row, { layout: 'column' }),
      row,
      /^its layers stand in a column instead of a row$/,
    ],
    [
      'a fill added',
      attrs(row, { fill: '#eeeeee' }),
      row,
      /^a fill was added$/,
    ],
    [
      'a fill removed',
      attrs(button, { fill: [], bind: undefined }),
      button,
      /^the fill was removed$/,
    ],
    [
      'a gradient',
      attrs(button, { fill: gradient, bind: undefined }),
      button,
      /^the fill is a gradient now, not a colour$/,
    ],
    [
      'corners rounded',
      attrs(row, { radius: 12 }),
      row,
      /^the rounded corners were added$/,
    ],
    [
      'a border',
      attrs(row, { stroke: '#ff0000', strokeWidth: 2 }),
      row,
      /^the border was added$/,
    ],
    [
      'a font',
      span('family="Inter">Pricing', 'family="Georgia">Pricing'),
      heading,
      /^the font changed from Inter to Georgia$/,
    ],
    [
      'a larger part of a text',
      span(
        'Pricing</span>',
        'Pri</span><b><span size={60} family="Inter">cing</span></b>',
      ),
      heading,
      /size/,
    ],
    [
      'a shadow',
      attrs(row, {
        effects: [
          {
            type: 'dropShadow',
            color: { r: 0, g: 0, b: 0, a: 0.2 },
            offset: { x: 0, y: 4 },
            radius: 12,
            visible: true,
          },
        ],
      }),
      row,
      /^the shadow or blur was added$/,
    ],
    [
      'a rotation',
      attrs(row, { rotation: 15 }),
      row,
      /^the rotation changed from 0 to 15$/,
    ],
    ['another order', order((l) => [...l].reverse()), row, /order/],
    ['a deleted token', withoutToken('color.accent'), null, /deleted/],
  ])('%s', (_, change, layer, what) => {
    const { notCarried } = reportOf(change);
    expect(notCarried).toHaveLength(1);
    expect(notCarried[0]!.what).toMatch(what);
    if (layer) {
      expect(notCarried[0]!.node).toBe(layer());
      expect(notCarried[0]!.name).toBe(contract.layers[layer()]!.name);
    } else
      expect(notCarried[0]).toMatchObject({
        token: 'color.accent',
        name: 'color.accent',
      });
  });

  it('leaves corners made square to the comparison', () => {
    const report = reportOf(
      attrs(button, { radius: undefined, bind: undefined }),
    );
    expect(report.notCarried).toEqual([]);
    // of the button in every card
    expect(report.violations).toMatchObject(
      ['first', 'second'].map(() => ({
        attr: 'radius',
        verdict: 'design-ahead',
        design: 0,
      })),
    );
  });

  it('names the outermost of the layers that were added', () => {
    const added = (into: string) =>
      `${into}<Frame id="note" name="Note" x={0} y={0} w={90} h={40}><Text id="words" name="Words" x={0} y={0} w={80} h={20}><span>New</span></Text></Frame>`;
    const report = (tag: string) => {
      const text = withPart(design, tag, '>', added);
      expect(text).not.toBe(design);
      return check(
        contract,
        designState(text, contract),
        render(SOURCES),
        SOURCES,
      );
    };
    const note = {
      node: 'note',
      name: 'Note',
      what: 'the layer was added',
      unseen: true,
    };
    expect(report(` id="${id.row}"`).notCarried).toEqual([note]);
    expect(report(` id="${id.variant}"`).notCarried).toEqual([note]);
    expect(report('<Page ').notCarried).toEqual([note]);
  });

  it('calls a component on the canvas no layer until an instance shows it', () => {
    const text = withPart(
      design,
      '<Page ',
      '>',
      (page) =>
        `${page}<ComponentSet id="new" name="New" x={0} y={900} w={90} h={90} axes={[]} defaultVariant="new-1" propDefs={[]}><Variant id="new-1" name="Default" x={0} y={0} w={80} h={80} variant={{}}></Variant></ComponentSet>`,
    );
    expect(designState(text, contract).layers).toHaveProperty('new-1');
    expect(
      reportOf(() => parse(text, { mode: 'strict' }).doc).notCarried,
    ).toEqual([]);
  });

  it('does not repeat what is compared, nor what the layout does with it', () => {
    const report = reportOf(attrs(row, { gap: 40 }));
    expect(report.notCarried).toEqual([]);
    expect(planDesignToCode(contract, report, SOURCES).edits).toMatchObject([
      { from: '20', to: '40' },
    ]);
    // the second card moves along with the gap
    const moved = reportOf((d) =>
      attrs(() => id.card, { x: 280 })(attrs(row, { gap: 40 })(d)),
    );
    expect(moved.notCarried).toEqual([]);
  });

  it('follows the layers to a copy of the design', () => {
    const copy = retargetContract(contract, (x) => `copy-${x}`);
    const report = check(
      copy,
      {
        ...designState(design, contract),
        layers: Object.fromEntries(
          Object.entries(copy.layers).map(([k, l]) => [
            k,
            k === `copy-${id.heading}`
              ? {
                  ...l,
                  hidden: true as const,
                  details: { ...l.details, visible: 'no' },
                }
              : l,
          ]),
        ),
      },
      render(SOURCES),
      SOURCES,
    );
    expect(report.notCarried).toMatchObject([
      { node: `copy-${id.heading}`, what: 'the layer is hidden' },
    ]);
    expect(copy.layers[`copy-${id.heading}`]!.in).toMatch(/^copy-/);
  });

  it('calls no layer of a copy new that the program does not show', () => {
    // a layer that nothing on the page was found for has no node
    const { [id.heading]: _, ...nodes } = contract.nodes;
    const copy = retargetContract({ ...contract, nodes }, (x) => `copy-${x}`);
    expect(Object.keys(copy.layers).sort()).toEqual(
      Object.keys(contract.layers)
        .map((x) => `copy-${x}`)
        .sort(),
    );
  });

  it('says what a copy of the design has no more', () => {
    const copy = retargetContract(contract, (x) =>
      x === id.heading ? undefined : `copy-${x}`,
    );
    const { [id.heading]: _, ...left } = copy.layers;
    const report = check(
      copy,
      { ...designState(design, contract), layers: left },
      render(SOURCES),
      SOURCES,
    );
    expect(report.notCarried).toEqual([
      {
        node: id.heading,
        name: 'Pricing',
        what: 'the layer was deleted',
        unseen: true,
      },
    ]);
  });
});
