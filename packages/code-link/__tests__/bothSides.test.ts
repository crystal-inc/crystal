import { beforeAll, describe, expect, it } from 'vitest';
import { parse, print, type CrystalDocument } from '@repo/crystal-format';
import { check, differs, type Report } from '../src/check';
import { buildContract, type Contract } from '../src/contract';
import { derive } from '../src/derive';
import { designState } from '../src/design';
import { emitCrystal } from '../src/emit';
import { designFollowsCode } from '../src/follow';
import type { Frame, FrameNode } from '../src/frame';
import { probe } from '../src/probe';
import { reagree } from '../src/sync';
import { rebuild, render, SOURCES } from './_program';
import { agreedOn } from './_shown';

// What a designer and a developer both did, of which nothing makes an edit: once
// both show the same it is agreed on, and what comes after is held against that.

const card = (id: string, y: number, name: string) =>
  `<Instance id="${id}" name="${id}" x={0} y={${y}} w={200} h={100} of="card-1" ofSet="card" props={{"name":"${name}"}} />`;
const design = `<Crystal version="1">
<Tokens id="code" name="Code">
  color.line: color = "#d0d0d0"
  size.line: dimension = "2px"
</Tokens>
<Page id="page" name="Page">
  <ComponentSet id="card" name="Card" x={0} y={900} w={300} h={160} axes={[]} defaultVariant="card-1" propDefs={[{"id":"name","name":"Name","type":"text","defaultValue":"Name"}]}>
    <Variant id="card-1" name="Default" x={10} y={10} w={200} h={100} fill="#ffffff" variant={{}}>
      <Text id="title" name="Title" x={8} y={8} w={80} h={20} fill="#000000" propRefs={{"characters":"name"}}><span family="Inter" size={14}>Name</span></Text>
      <Frame id="dot" name="Dot" x={8} y={60} w={10} h={10} fill="#5b3df5" />
    </Variant>
  </ComponentSet>
  <Frame id="root" name="Root" x={0} y={0} w={900} h={700} fill="#eeeeee">
    <Frame id="box" name="Box" x={300} y={0} w={400} h={200} fill="#dddddd" stroke="#cccccc" strokeWidth={1}>
      <Text id="words" name="Words" x={20} y={30} w={200} h={40} fill="#333333"><p><span family="Inter" size={20}>All the words</span></p></Text>
      <Frame id="bare" name="Bare" x={20} y={90} w={50} h={50} fill={[]} />
    </Frame>
    ${card('one', 0, 'Starter')}
    ${card('two', 120, 'Studio')}
  </Frame>
</Page></Crystal>`;
const doc = parse(design, { mode: 'strict' }).doc;

type Change = (doc: CrystalDocument) => CrystalDocument;
const set =
  (id: string, patch: Record<string, unknown>): Change =>
  (d) => {
    const n = d.nodes.get(id)!;
    const attrs = Object.fromEntries(
      Object.entries({ ...n.attrs, ...patch }).filter(
        ([, v]) => v !== undefined,
      ),
    ) as typeof n.attrs;
    return { ...d, nodes: new Map(d.nodes).set(id, { ...n, attrs }) };
  };
const removed =
  (id: string): Change =>
  (d) => {
    const gone = new Set([id]);
    for (const n of d.nodes.values())
      if (n.parentId && gone.has(n.parentId)) gone.add(n.id);
    return {
      ...d,
      nodes: new Map([...d.nodes].filter(([k]) => !gone.has(k))),
      childOrder: new Map(
        [...d.childOrder].map(([k, l]) => [k, l.filter((x) => !gone.has(x))]),
      ),
    };
  };

type Code = (frame: Frame) => Frame;
const painted =
  (patch: Partial<FrameNode>, ...keys: string[]): Code =>
  (f) => ({
    ...f,
    nodes: f.nodes.map((n) =>
      keys.includes(n.key)
        ? { ...n, ...patch, paint: { ...n.paint, ...patch.paint } }
        : n,
    ),
  });
const bare =
  (paint: string, key: string): Code =>
  (f) => ({
    ...f,
    nodes: f.nodes.map((n) =>
      n.key === key
        ? {
            ...n,
            paint: Object.fromEntries(
              Object.entries(n.paint).filter(([k]) => k !== paint),
            ),
          }
        : n,
    ),
  });
const without =
  (...keys: string[]): Code =>
  (f) => ({
    ...f,
    nodes: f.nodes.filter(
      (n) => !keys.some((k) => n.key === k || n.key.startsWith(`${k}/`)),
    ),
  });

const agreed = agreedOn(design);
// the box has its border in the code as well
const frame = painted(
  { paint: { stroke: 'rgb(204, 204, 204)', strokeWidth: 1 } },
  'box',
)(agreed.frame);

const compare = (contract: Contract, text: string, code: Frame) =>
  check(contract, designState(text, contract), code, new Map());
/** What makes a host record the agreement. */
const agreesAnew = ({ items }: Report) =>
  items.some((i) => i.verdict === 'agreed');
const said = (report: Report) => [
  ...report.violations.map((i) => `${i.node}.${i.attr} ${i.verdict}`),
  ...report.notCarried.map(({ name, what }) => `${name}: ${what}`),
];

describe('a change made in the design and in the code', () => {
  const border = (stroke: string, strokeWidth: number) => ({
    paint: { stroke, strokeWidth },
  });
  const known: Array<[string, Change, Code, said: string]> = [
    [
      'an opacity',
      set('box', { opacity: 0.5 }),
      painted({ paint: { opacity: 0.5 } }, 'box'),
      'Box: the opacity changed from 1 to 0.5',
    ],
    [
      'a border of another colour',
      set('box', { stroke: '#ff0000' }),
      painted(border('oklch(0.627955 0.257683 29.2339)', 1), 'box'),
      'Box: the border changed',
    ],
    [
      'a border of another width',
      set('box', { strokeWidth: 3 }),
      painted(border('rgb(204, 204, 204)', 3), 'box'),
      'Box: the border changed',
    ],
    [
      'a border that was added',
      set('bare', { stroke: '#ff0000', strokeWidth: 2 }),
      painted(border('rgb(255, 0, 0)', 2), 'bare'),
      'Bare: the border was added',
    ],
    [
      'a border from a token',
      set('bare', { stroke: '{color.line}', strokeWidth: '{size.line}' }),
      painted(border('rgb(208, 208, 208)', 2), 'bare'),
      'Bare: the border was added',
    ],
    [
      'a border that was removed',
      set('box', { stroke: undefined, strokeWidth: undefined }),
      (f) => bare('strokeWidth', 'box')(bare('stroke', 'box')(f)),
      'Box: the border was removed',
    ],
    [
      'a fill that was added',
      set('bare', { fill: '#00ff00' }),
      painted({ paint: { fill: 'rgb(0, 255, 0)' } }, 'bare'),
      'Bare: a fill was added',
    ],
    [
      'a fill that was removed',
      set('box', { fill: [] }),
      bare('fill', 'box'),
      'Box: the fill was removed',
    ],
    [
      'a place',
      set('words', { x: 60 }),
      painted({ box: { x: 360, y: 30, w: 200, h: 40 } }, 'words'),
      'Words: its position changed from 20, 30 to 60, 30',
    ],
    [
      'a hidden layer',
      set('words', { visible: false }),
      without('words'),
      'Words: the layer is hidden',
    ],
    [
      'a deleted layer',
      removed('words'),
      without('words'),
      'Words: the layer was deleted',
    ],
    [
      'a deleted layer with layers in it',
      removed('box'),
      without('box', 'words', 'bare'),
      'Box: the layer was deleted',
    ],
    [
      'a deleted card',
      removed('two'),
      without('two'),
      'two: the layer was deleted',
    ],
    [
      'a layer deleted in every card',
      removed('dot'),
      without('one/dot', 'two/dot'),
      'Dot: the layer was deleted',
    ],
    [
      'an opacity in every card',
      set('dot', { opacity: 0.25 }),
      painted({ paint: { opacity: 0.25 } }, 'one/dot', 'two/dot'),
      'Dot: the opacity changed from 1 to 0.25',
    ],
  ];

  it.each(known)(
    '%s: listed until the code has it, then agreed on',
    (_, change, code, what) => {
      const text = print(change(doc));
      const before = compare(agreed.contract, text, frame);
      expect(before.notCarried.map((n) => `${n.name}: ${n.what}`)).toEqual([
        what,
      ]);
      // the code can still settle it
      expect(before.notCarried[0]!.unseen).toBeUndefined();
      expect(agreesAnew(before)).toBe(false);

      const after = compare(agreed.contract, text, code(frame));
      expect(said(after)).toEqual([]);
      expect(agreesAnew(after)).toBe(true);

      const contract = reagree(agreed.contract, after, new Map());
      const next = compare(contract, text, code(frame));
      expect(said(next)).toEqual([]);
      expect(agreesAnew(next)).toBe(false);
      // taken back in the design alone, it is a change again
      expect(said(compare(contract, design, code(frame)))).not.toEqual([]);
    },
  );

  it.each(known)('%s: not agreed on by the code alone', (_, __, code) => {
    const report = compare(agreed.contract, design, code(frame));
    expect(agreesAnew(report)).toBe(false);
  });

  it.each([
    ['a deleted layer', removed('words')],
    ['a deleted card', removed('two')],
    ['a layer deleted in every card', removed('dot')],
    ['a hidden layer', set('words', { visible: false })],
  ])('%s: not agreed on by a page that shows nothing', (_, change) => {
    const text = print(change(doc));
    const report = compare(agreed.contract, text, { ...frame, nodes: [] });
    expect(agreesAnew(report)).toBe(false);
    expect(report.notCarried).toHaveLength(1);
  });

  it('is not agreed on while one card does not have it', () => {
    const text = print(set('dot', { opacity: 0.25 })(doc));
    const one = painted({ paint: { opacity: 0.25 } }, 'one/dot')(frame);
    expect(said(compare(agreed.contract, text, one))).toEqual([
      'Dot: the opacity changed from 1 to 0.25',
    ]);
  });

  it('is agreed on by itself: what else changed there stays', () => {
    const text = print(set('box', { opacity: 0.5, blend: 'multiply' })(doc));
    const code = painted({ paint: { opacity: 0.5 } }, 'box')(frame);
    const report = compare(agreed.contract, text, code);
    expect(said(report)).toEqual(['Box: its blend mode changed']);
    const contract = reagree(agreed.contract, report, new Map());
    expect(said(compare(contract, text, code))).toEqual([
      'Box: its blend mode changed',
    ]);
  });

  it('takes a border that is not the same all round for another one', () => {
    const text = print(set('box', { strokeWidth: 3 })(doc));
    const code = painted(
      { border: 'uneven', ...border('rgb(204, 204, 204)', 3) },
      'box',
    )(frame);
    expect(said(compare(agreed.contract, text, code))).toEqual([
      'Box: the border changed',
    ]);
  });
});

describe('corners made square', () => {
  const round = agreedOn(print(set('box', { radius: 12 })(doc)));
  const square = bare('radius', 'box')(round.frame);
  const roundText = print(set('box', { radius: 12 })(doc));

  it.each([
    ['0', { radius: 0 }],
    ['no radius', {}],
  ])('are agreed on when the design has %s', (_, patch) => {
    const text = print(set('box', patch)(doc));
    const left = compare(round.contract, text, round.frame);
    expect(said(left)).toEqual(['box.radius design-ahead']);
    const report = compare(round.contract, text, square);
    expect(
      report.items.find((i) => i.node === 'box' && i.attr === 'radius')
        ?.verdict,
    ).toBe('agreed');
    expect(report.notCarried).toEqual([]);
    const next = reagree(round.contract, report, new Map());
    expect(said(compare(next, text, square))).toEqual([]);
    expect(said(compare(next, text, round.frame))).toEqual([
      'box.radius code-ahead',
    ]);
  });

  it('are followed from the code', () => {
    const report = compare(round.contract, roundText, square);
    expect(said(report)).toEqual(['box.radius code-ahead']);
    const now = parse(roundText, { mode: 'strict' }).doc;
    const after = print(designFollowsCode(now, round.contract, report));
    const next = compare(round.contract, after, square);
    expect(next.violations.filter(differs)).toEqual([]);
    expect(next.notCarried).toEqual([]);
  });
});

describe('a change that the page of the code does not show', () => {
  it.each<[string, Change]>([
    ['where a border lies on the edge', set('box', { strokeAlign: 'inside' })],
    ['an alignment', set('words', { vAlign: 'bottom' })],
    ['a blend mode', set('box', { blend: 'multiply' })],
  ])('is listed as one only linking again agrees on: %s', (_, change) => {
    const text = print(change(doc));
    const report = compare(agreed.contract, text, frame);
    expect(report.notCarried).toMatchObject([{ unseen: true }]);
    expect(agreesAnew(report)).toBe(false);
    // linked again with the design as it is now
    expect(said(compare(agreedOn(text).contract, text, frame))).toEqual([]);
  });
});

describe('a card taken out of the middle on both sides', () => {
  let contract: Contract;
  let text: string;
  const plans = "{ name: 'Starter' },\n  { name: 'Studio' },";
  const three = `${plans}\n  { name: 'Agency' },`;
  const program = (list: string) =>
    new Map(SOURCES).set(
      'src/App.tsx',
      SOURCES.get('src/App.tsx')!.replace(plans, list),
    );
  beforeAll(async () => {
    const sources = program(three);
    const map = await probe(sources, rebuild(sources));
    const der = derive(map, sources);
    contract = buildContract(der, 'test', map.baseline.viewport);
    text = emitCrystal(der, { title: 'Live', viewport: map.baseline.viewport });
  });
  const layerOf = (key: string) =>
    Object.entries(contract.nodes).find(([, n]) => n.frameKey === key)![0];
  const taken = (key: string) =>
    print(removed(layerOf(key))(parse(text, { mode: 'strict' }).doc));

  it.each([
    ['first', 'root/row/card0', "{ name: 'Studio' },\n  { name: 'Agency' },"],
    ['second', 'root/row/card1', "{ name: 'Starter' },\n  { name: 'Agency' },"],
    ['last', 'root/row/card2', plans],
  ])('is agreed on when it is the %s', (_, key, list) => {
    const now = taken(key);
    const sources = program(list);
    const held = (c: Contract, t = now) =>
      check(c, designState(t, c), render(sources), sources);
    const report = held(contract);
    expect(said(report)).toEqual([]);
    expect(agreesAnew(report)).toBe(true);
    const next = reagree(contract, report, sources);
    const again = held(next);
    expect(said(again)).toEqual([]);
    expect(again.items.filter((i) => i.attr === 'text')).toHaveLength(5);
    expect(agreesAnew(again)).toBe(false);
  });

  it('is not when the code took out another one', () => {
    const sources = program("{ name: 'Starter' },\n  { name: 'Agency' },");
    const now = taken('root/row/card0');
    const report = check(
      contract,
      designState(now, contract),
      render(sources),
      sources,
    );
    expect(said(report)).not.toEqual([]);
  });
});
