import { describe, expect, it } from 'vitest';
import { parse, print, type CrystalDocument } from '@repo/crystal-format';
import { check, differs } from '../src/check';
import { designState } from '../src/design';
import { designFollowsCode } from '../src/follow';
import type { Frame, FrameNode } from '../src/frame';
import { planDesignToCode } from '../src/sync';
import { agreedOn } from './_shown';

/**
 * Two cards of one component, each with its name; the component holds a badge
 * that is an instance itself. Whatever becomes of an instance, a value nobody
 * gave it (another card's name, the component's default) is no claim of it.
 */
const label = (id: string, prop: string, text: string) =>
  `<Text id="${id}" name="${id}" x={8} y={8} w={80} h={20} fill="#000000" propRefs={{"characters":"${prop}"}}><span family="Inter" size={14}>${text}</span></Text>`;
const component = (id: string, x: number, prop: string, body: string) =>
  `<ComponentSet id="${id}" name="${id}" x={${x}} y={600} w={260} h={160} axes={[]} defaultVariant="${id}-1" propDefs={[{"id":"${prop}","name":"${prop}","type":"text","defaultValue":"Default"}]}>
    <Variant id="${id}-1" name="Default" x={10} y={10} w={200} h={100} fill="#ffffff" radius={12} variant={{}}>${body}</Variant>
  </ComponentSet>`;
const instance = (id: string, of: string, x: number, props: object, w = 200) =>
  `<Instance id="${id}" name="${id}" x={${x}} y={40} w={${w}} h={${w === 200 ? 100 : 30}} of="${of}-1" ofSet="${of}" props={${JSON.stringify(props)}} />`;
const design = `<Crystal version="1"><Page id="page" name="Page">
  ${component('badge', 0, 'mark', label('mark', 'mark', 'Default'))}
  ${component('card', 300, 'name', `${label('title', 'name', 'Starter')}${instance('tag', 'badge', 100, { mark: 'New' }, 60)}`)}
  ${component('tile', 600, 'head', label('head', 'head', 'Tile'))}
  <Frame id="root" name="Root" x={0} y={0} w={800} h={500} fill="#eeeeee">
    <Frame id="row" name="Row" x={0} y={0} w={700} h={300} fill="#dddddd">
      ${instance('one', 'card', 20, { name: 'Starter' })}
      ${instance('two', 'card', 260, { name: 'Studio' })}
    </Frame>
  </Frame>
</Page></Crystal>`;

const { frame, contract } = agreedOn(design);

type Change = (doc: CrystalDocument) => CrystalDocument;
const doc = parse(design, { mode: 'strict' }).doc;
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
/** The layers of `text` below `layer`, in it as they are. */
const holding =
  (layer: string, text: string): Change =>
  (d) => {
    const body = parse(
      `<Crystal version="1"><Page id="p" name="P"><Frame id="${layer}" name="" x={0} y={0} w={1} h={1}>${text}</Frame></Page></Crystal>`,
      { mode: 'strict' },
    ).doc;
    return {
      ...d,
      nodes: new Map([...body.nodes, ...d.nodes]),
      childOrder: new Map([...body.childOrder, ...d.childOrder]).set(
        `node:${layer}`,
        [
          ...(d.childOrder.get(`node:${layer}`) ?? []),
          ...body.childOrder.get(`node:${layer}`)!,
        ],
      ),
    };
  };
const all =
  (...changes: Change[]): Change =>
  (d) =>
    changes.reduce((x, change) => change(x), d);
const plainText = (id: string, text: string) =>
  label(id, '', text).replace(/ propRefs=\{\{.*?\}\}/, '');
/** An instance that was detached: a frame that looks the same, with layers of its own. */
const detached = (id: string, name: string) =>
  all(
    set(id, {
      of: undefined,
      ofSet: undefined,
      props: undefined,
      fill: '#ffffff',
      radius: 12,
    }),
    holding(id, plainText(`${id}-title`, name)),
  );
const swapped = (id: string, props: object) =>
  set(id, { of: 'tile-1', ofSet: 'tile', props });

const reportOf = (change: Change) =>
  check(contract, designState(print(change(doc)), contract), frame, new Map());

describe('a value nobody gave a layer of an instance', () => {
  it.each<[string, Change, string[]]>([
    ['is untouched', (d) => d, []],
    ['was deleted', removed('two'), ['two: the layer was deleted']],
    [
      'was deleted with the frame it was in',
      removed('row'),
      ['Row: the layer was deleted'],
    ],
    [
      'was deleted with an instance in it',
      removed('one'),
      ['one: the layer was deleted'],
    ],
    [
      'was deleted inside the component of another',
      removed('tag'),
      ['tag: the layer was deleted'],
    ],
    [
      'shows another component',
      swapped('two', { head: 'Studio' }),
      ['two: it shows another component now'],
    ],
    [
      'shows another component inside the component of another',
      swapped('tag', { head: 'New' }),
      ['tag: it shows another component now'],
    ],
    [
      'was detached',
      detached('two', 'Studio'),
      ['two: it is no instance of its component any more'],
    ],
    [
      'was detached when its component was deleted',
      all(
        removed('card'),
        detached('one', 'Starter'),
        detached('two', 'Studio'),
      ),
      [
        'one: it is no instance of its component any more',
        'two: it is no instance of its component any more',
        'card: the layer was deleted',
      ],
    ],
    [
      'has lost its component',
      removed('card'),
      ['card: the layer was deleted'],
    ],
    [
      'has lost the component of an instance in it',
      removed('badge'),
      ['badge: the layer was deleted'],
    ],
    ['is hidden', set('two', { visible: false }), ['two: the layer is hidden']],
    [
      'is hidden inside the component of another',
      set('tag', { visible: false }),
      ['tag: the layer is hidden'],
    ],
  ])('is no claim when the instance %s', (_, change, said) => {
    const report = reportOf(change);
    expect(report.violations).toEqual([]);
    expect(planDesignToCode(contract, report, new Map())).toEqual({
      edits: [],
      agent: [],
      conflicts: [],
    });
    expect(
      report.notCarried.map(({ name, what }) => `${name}: ${what}`).sort(),
    ).toEqual([...said].sort());
  });

  it('is one when the design gives it, in an instance or in one inside it', () => {
    const { violations } = reportOf(
      all(
        set('two', { props: { name: 'Atelier' } }),
        set('tag', { props: { mark: 'Old' }, w: 70 }),
      ),
    );
    expect(
      violations.map((i) => `${i.node}.${i.attr} ${i.base} → ${i.design}`),
    ).toEqual([
      'one/tag.w 60 → 70',
      'one/tag/mark.text New → Old',
      'two/title.text Studio → Atelier',
      'two/tag.w 60 → 70',
      'two/tag/mark.text New → Old',
    ]);
  });
});

describe('a change in the code of a card', () => {
  /** The program with other values for some of its nodes. */
  const showing = (other: Record<string, Partial<FrameNode>>): Frame => ({
    ...frame,
    nodes: frame.nodes.map((n) => ({
      ...n,
      ...other[n.key],
      paint: { ...n.paint, ...other[n.key]?.paint },
    })),
  });
  // the second card is called "Pro" now, in larger letters
  const renamed = showing({
    'two/title': { text: 'Pro', paint: { fontSize: 20 } },
  });
  const followed = (change: Change, code = renamed) => {
    const text = print(change(doc));
    const now = parse(text, { mode: 'strict' }).doc;
    const report = check(
      contract,
      designState(text, contract),
      code,
      new Map(),
    );
    const after = print(designFollowsCode(now, contract, report));
    expect(parse(after, { mode: 'strict' }).diagnostics).toEqual([]);
    const next = check(contract, designState(after, contract), code, new Map());
    return {
      text,
      after,
      left: next.items
        .filter(differs)
        .map((i) => `${i.node}.${i.attr} ${i.design} → ${i.code}`),
      notCarried: next.notCarried,
    };
  };

  it('reaches the instance that shows it', () => {
    const { after } = followed((d) => d);
    expect(after).toContain('props={{"name":"Pro"}}');
  });

  it('reaches the component when all its instances show it', () => {
    const paint = { fill: '#fafaf9', radius: 20 };
    const { after, left, notCarried } = followed(
      (d) => d,
      showing({ one: { paint }, two: { paint } }),
    );
    expect(left).toEqual([]);
    expect(notCarried).toEqual([]);
    const { nodes } = parse(after, { mode: 'strict' }).doc;
    expect(nodes.get('card-1')!.attrs).toMatchObject(paint);
    for (const id of ['one', 'two']) {
      expect(nodes.get(id)!.attrs).not.toHaveProperty('fill');
      expect(nodes.get(id)!.attrs).not.toHaveProperty('radius');
    }
  });

  it('stays listed when one instance shows it: the component is all of them', () => {
    const { text, after, left } = followed(
      (d) => d,
      showing({
        two: { paint: { fill: '#fafaf9' } },
        'two/title': { paint: { fontSize: 20 } },
      }),
    );
    expect(after).toBe(text);
    expect(left).toEqual([
      'two.fill #ffffff → #fafaf9',
      'two/title.fontSize 14 → 20',
    ]);
  });

  it('is the size of the instance alone', () => {
    const { after, left } = followed(
      (d) => d,
      showing({ two: { box: { x: 260, y: 40, w: 240, h: 100 } } }),
    );
    expect(left).toEqual([]);
    const { nodes } = parse(after, { mode: 'strict' }).doc;
    expect(nodes.get('two')!.attrs.w).toBe(240);
    expect(nodes.get('one')!.attrs.w).toBe(200);
    expect(nodes.get('card-1')!.attrs.w).toBe(200);
  });

  it('reaches an instance inside the component when it is in all of them', () => {
    const tag = (x: number) => ({ box: { x, y: 40, w: 90, h: 30 } });
    const inAll = followed(
      (d) => d,
      showing({
        'one/tag': tag(120),
        'two/tag': tag(360),
        'one/tag/mark': { text: 'Hot' },
        'two/tag/mark': { text: 'Hot' },
      }),
    );
    expect(inAll.left).toEqual([]);
    expect(
      parse(inAll.after, { mode: 'strict' }).doc.nodes.get('tag')!.attrs,
    ).toMatchObject({
      w: 90,
      props: { mark: 'Hot' },
    });

    const inOne = followed(
      (d) => d,
      showing({ 'two/tag/mark': { text: 'Hot' } }),
    );
    expect(inOne.after).toBe(inOne.text);
    expect(inOne.left).toEqual(['two/tag/mark.text New → Hot']);
  });

  it.each<[string, Change]>([
    ['was deleted', removed('two')],
    ['was deleted with the frame it was in', removed('row')],
    ['shows another component', swapped('two', { head: 'Studio' })],
    ['was detached', detached('two', 'Studio')],
  ])('leaves the design as it is when the instance %s', (_, change) => {
    const { text, after } = followed(change);
    expect(after).toBe(text);
  });
});
