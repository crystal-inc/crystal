import { beforeAll, describe, expect, it } from 'vitest';
import {
  parse,
  print,
  type CrystalAttrs,
  type CrystalDocument,
} from '@repo/crystal-format';
import { check, differs, type Report } from '../src/check';
import { bindDesign, matchDesign } from '../src/connect';
import type { Contract } from '../src/contract';
import { derive, withIdPrefix, type Derivation } from '../src/derive';
import { designState } from '../src/design';
import { designTree } from '../src/designTree';
import { emitCrystal } from '../src/emit';
import { designFollowsCode } from '../src/follow';
import type { Frame } from '../src/frame';
import { probe } from '../src/probe';
import { planDesignToCode } from '../src/sync';
import { withToken } from './_designEdits';
import { rebuild, render, SOURCES } from './_program';

// The program is found again although the design changed a little. What it was
// found by is no agreement: the difference is still the design's afterwards.

let derived: Derivation;
let design: string;
let contract: Contract;
let layer: (key: string) => string;
const frame = render(SOURCES);

const bind = (text: string, code: Frame = frame) =>
  bindDesign(designTree(text), derived, code, code.viewport, null);
const compare = (held: Contract, text: string, code: Frame = frame) =>
  check(held, designState(text, held), code, SOURCES);

beforeAll(async () => {
  const map = await probe(SOURCES, rebuild());
  derived = derive(map, SOURCES);
  design = emitCrystal(withIdPrefix(derived, 'design-'), {
    title: 'Pricing',
    viewport: map.baseline.viewport,
  });
  contract = bind(design);
  layer = (key) => {
    const [id, node] = Object.entries(contract.nodes).find(
      ([, n]) => n.frameKey === key,
    )!;
    // a layer in a card is the component's; the card itself is the instance's
    return node.instance && node.instance !== id ? node.master! : id;
  };
});

type Attrs = Record<string, unknown>;
type Change = (doc: CrystalDocument) => void;
const set =
  (id: () => string, patch: (attrs: Attrs) => Attrs): Change =>
  (doc) => {
    const { attrs } = doc.nodes.get(id())!;
    Object.assign(attrs, patch(attrs) as CrystalAttrs);
    for (const [key, value] of Object.entries(attrs))
      if (value === undefined) delete (attrs as Attrs)[key];
  };
const by = (id: () => string, attr: string, more: number) =>
  set(id, (a) => ({ [attr]: Number(a[attr]) + more }));
const changed = (...changes: Change[]) => {
  const { doc } = parse(design, { mode: 'strict' });
  for (const change of changes) change(doc);
  return print(doc);
};

const heading = () => layer('root/heading');
const row = () => layer('root/row');
const card = () => layer('root/row/card1');
const variant = () => contract.nodes[card()]!.master!;
const button = () => layer('root/row/card0/button');

const said = (report: Report) => [
  ...new Set(
    [...report.items, ...report.tokens]
      .filter(differs)
      .map((x) => `${'attr' in x ? x.attr : x.path} ${x.verdict}`),
  ),
  ...report.notCarried.map((n) => n.what),
];

/** Nothing of the code comes back into the design, and nothing passes for agreed. */
function connectedAgain(text: string, code: Frame = frame) {
  expect(matchDesign(designTree(text), code).unmet).toEqual([]);
  const held = bind(text, code);
  const report = compare(held, text, code);
  const { doc } = parse(text, { mode: 'strict' });
  expect(print(designFollowsCode(doc, held, report))).toBe(print(doc));
  return { held, report };
}

describe('connecting a changed design again', () => {
  it('keeps the weight the designer gave a title, though it finds the title', () => {
    const text = changed(
      set(variant, () => ({ blend: 'multiply' })),
      (doc) => {
        const node = doc.nodes.get(heading())!;
        const lighter = JSON.stringify(node.text).replaceAll('700', '600');
        expect(lighter).not.toBe(JSON.stringify(node.text));
        (node as { text: unknown }).text = JSON.parse(lighter);
      },
    );
    expect(said(compare(contract, text))).toEqual([
      'fontWeight design-ahead',
      'its blend mode changed',
    ]);
    const { held, report } = connectedAgain(text);
    // the page does not show a blend mode, so that is agreed on
    expect(said(report)).toEqual(['fontWeight design-ahead']);
    expect(report.violations).toMatchObject([{ design: 600, code: 700 }]);
    expect(planDesignToCode(held, report, SOURCES).agent).toMatchObject([
      { node: heading(), attr: 'fontWeight', from: 700, to: 600 },
    ]);
  });

  it.each<[string, () => string, string[]]>([
    ['a width of a card', () => changed(by(card, 'w', 1)), ['w design-ahead']],
    [
      'a height of a row',
      () => changed(by(row, 'h', -0.75)),
      ['h design-ahead'],
    ],
    [
      'a radius',
      () => changed(by(button, 'radius', 0.5)),
      ['radius design-ahead'],
    ],
    [
      'corners made square',
      () => changed(set(button, () => ({ radius: undefined }))),
      ['radius design-ahead'],
    ],
    [
      'a radius of 0',
      () => changed(set(button, () => ({ radius: 0 }))),
      ['radius design-ahead'],
    ],
    [
      'a token',
      () => withToken(design, 'size.radius', '14.5px'),
      ['radius design-ahead', 'size.radius design-ahead'],
    ],
    [
      'a token by less than is compared on a layer',
      () => withToken(design, 'size.radius', '14.25px'),
      ['size.radius design-ahead'],
    ],
    [
      'a gap a constant decides',
      () => changed(by(row, 'gap', 1), by(card, 'x', 1)),
      ['gap design-ahead'],
    ],
    [
      'a place of a box',
      () => changed(by(row, 'x', 1)),
      ['its position changed from 40, 40 to 41, 40'],
    ],
    [
      'a place of a text',
      () => changed(by(heading, 'x', 2)),
      ['its position changed from 40, 0 to 42, 0'],
    ],
    [
      'a height of a text on the page',
      () => changed(by(heading, 'y', 2)),
      ['its position changed from 40, 0 to 40, 2'],
    ],
    [
      'a text that went far down',
      () => changed(by(heading, 'y', 40)),
      ['its position changed from 40, 0 to 40, 40'],
    ],
    [
      'a place in every card',
      () => changed(by(button, 'x', -1)),
      ['its position changed from 24, 140 to 23, 140'],
    ],
    [
      'a width in every card',
      () => changed(by(button, 'w', 1)),
      ['the width changed from 192 to 193'],
    ],
    [
      'a fill that was removed',
      () => changed(set(button, () => ({ fill: [], bind: undefined }))),
      ['the fill was removed'],
    ],
  ])('keeps %s as a change of the design', (_, text, what) => {
    const now = text();
    expect(said(compare(contract, now))).toEqual(what);
    const { report } = connectedAgain(now);
    expect(said(report)).toEqual(what);
  });

  it.each<[string, () => string, string]>([
    ['a colour', () => withToken(design, 'color.accent', '#5b3df4'), 'fill'],
    ['a place', () => changed(by(row, 'x', 3)), 'x'],
    ['a size', () => changed(by(card, 'w', 3)), 'w'],
    ['a radius', () => changed(by(button, 'radius', 3)), 'radius'],
  ])('asks the code for %s first when it is too far off', (_, text, attr) => {
    const { unmet } = matchDesign(designTree(text()), frame);
    expect(unmet.map((u) => u.attr)).toContain(attr);
  });

  it('has nothing left once the code shows the design', () => {
    const text = changed(by(row, 'x', 1));
    const { held } = connectedAgain(text);
    const moved: Frame = {
      ...frame,
      nodes: frame.nodes.map((n) =>
        n.key.startsWith('root/row')
          ? { ...n, box: { ...n.box, x: n.box.x + 1 } }
          : n,
      ),
    };
    expect(said(compare(held, text, moved)).filter(Boolean)).toEqual([]);
  });

  it('takes no difference in how two engines set a text for a change', () => {
    // the line of the browser is 6 higher and stands around the same middle
    const taller: Frame = {
      ...frame,
      nodes: frame.nodes.map((n) =>
        n.key === 'root/heading'
          ? { ...n, box: { ...n.box, y: n.box.y - 3, h: n.box.h + 6 } }
          : n,
      ),
    };
    expect(said(connectedAgain(design, taller).report)).toEqual([]);
  });

  it('does not take what one card shows for a change of the component', () => {
    const uneven: Frame = {
      ...frame,
      nodes: frame.nodes.map((n) =>
        n.key === 'root/row/card1/button'
          ? { ...n, box: { ...n.box, x: n.box.x + 0.75, w: n.box.w - 0.75 } }
          : n,
      ),
    };
    expect(connectedAgain(design, uneven).report.notCarried).toEqual([]);
  });

  it('moves a layer of a component once, however many cards show it', () => {
    const text = changed(by(button, 'x', -1));
    const { held } = connectedAgain(text);
    expect(held.layers[button()]!.at).toBe(contract.layers[button()]!.at);
  });

  it('connects a design with square corners to a program that has them', () => {
    const square: Frame = {
      ...frame,
      nodes: frame.nodes.map((n) => {
        const { radius: _, ...paint } = n.paint;
        return { ...n, paint };
      }),
    };
    const text = changed(
      set(button, () => ({ radius: 0 })),
      set(variant, () => ({ radius: 0, bind: undefined, fill: '#ffffff' })),
    );
    expect(said(connectedAgain(text, square).report)).toEqual([]);
  });

  it.each(['dimension', 'spacing', 'sizing', 'borderRadius'])(
    'compares a size a designer keeps as a %s token',
    (type) => {
      const typed = (radius: string) =>
        design.replace(
          /<Tokens[\s\S]*?<\/Tokens>/,
          `<Tokens id="code" name="Code">
 color.accent: color = "#5b3df5"
 color.ink: color = "#16141f"
 color.surface: color = "#ffffff"
 size.radius: ${type} = "${radius}"
</Tokens>`,
        );
      expect(said(connectedAgain(typed('14px')).report)).toEqual([]);
      expect(said(connectedAgain(typed('14.5px')).report)).toEqual([
        'radius design-ahead',
        'size.radius design-ahead',
      ]);
    },
  );

  it('has nothing to say of an untouched design', () => {
    expect(said(connectedAgain(design).report)).toEqual([]);
  });
});
