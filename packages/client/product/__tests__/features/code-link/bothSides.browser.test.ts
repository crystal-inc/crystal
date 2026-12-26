import { afterEach, describe, expect, it } from 'vitest';
import {
  parse,
  print,
  type CrystalAttrs,
  type CrystalDocument,
} from '@repo/crystal-format';
import type { Report } from '@repo/code-link/check';
import { reagree } from '@repo/code-link/sync';
import { capture, closePages, linked } from './_tailwindPage';

afterEach(closePages);

const agreesAnew = ({ items }: Report) =>
  items.some((i) => i.verdict === 'agreed');

const card = (name: string) =>
  `<article class="w-52 rounded-xl bg-white p-6"><h3 class="text-lg text-gray-900">${name}</h3></article>`;
const page = ({
  hero = '',
  names = ['Starter', 'Studio', 'Agency'],
  lead = '<p class="text-gray-500">Plans for every team</p>',
} = {}) =>
  `<main class="w-[760px] bg-gray-50 p-8"><header class="bg-stone-100 p-4 ${hero}"><h1 class="text-2xl">Pricing</h1></header>${lead}<section class="flex gap-4">${names.map(card).join('')}</section></main>`;

type Change = (doc: CrystalDocument, idOf: (key: string) => string) => void;
const set =
  (key: string, attrs: Record<string, unknown>): Change =>
  (doc, idOf) => {
    const node = doc.nodes.get(idOf(key))!;
    Object.assign(node.attrs, attrs as CrystalAttrs);
  };
const remove =
  (key: string): Change =>
  (doc, idOf) => {
    const gone = new Set([idOf(key)]);
    for (const n of doc.nodes.values())
      if (n.parentId && gone.has(n.parentId)) gone.add(n.id);
    for (const id of gone) (doc.nodes as Map<string, unknown>).delete(id);
    for (const [parent, ids] of doc.childOrder)
      (doc.childOrder as Map<string, unknown>).set(
        parent,
        ids.filter((id) => !gone.has(id)),
      );
  };
const HEADER = 'body/main0/header0';

describe('a change that the design and a real page both made', () => {
  it.each<[string, Change, Parameters<typeof page>[0]]>([
    [
      'a border',
      set(HEADER, { stroke: '#fb2c36', strokeWidth: 2 }),
      { hero: 'border-2 border-red-500' },
    ],
    ['an opacity', set(HEADER, { opacity: 0.5 }), { hero: 'opacity-50' }],
    ['a deleted text', remove('body/main0/p1'), { lead: '' }],
    [
      'the first card deleted',
      remove('body/main0/section2/article0'),
      { names: ['Studio', 'Agency'] },
    ],
    [
      'the last card deleted',
      remove('body/main0/section2/article2'),
      { names: ['Starter', 'Studio'] },
    ],
  ])('is agreed on: %s', async (_, change, code) => {
    const { baseline, contract, design, compare } = await linked(page());
    const { doc } = parse(design, { mode: 'strict' });
    change(
      doc,
      (key) =>
        Object.entries(contract.nodes).find(([, n]) => n.frameKey === key)![0],
    );
    const text = print(doc);
    expect(compare(text, baseline).notCarried).toHaveLength(1);

    const now = await capture(page(code));
    const report = compare(text, now);
    expect(report.notCarried).toEqual([]);
    // a border and a deletion move what is beside them: sizes, never a look
    expect(
      report.violations.filter(({ attr }) => !['w', 'h'].includes(attr)),
    ).toEqual([]);
    expect(agreesAnew(report)).toBe(true);
    const next = compare(text, now, reagree(contract, report, new Map()));
    expect(next.notCarried).toEqual([]);
    expect(agreesAnew(next)).toBe(false);
  });

  it.each([
    ['of one side', 'border-b-2 border-red-500'],
    ['of dashes', 'border-2 border-dashed border-red-500'],
    ['of another colour on one side', 'border-2 border-red-500 border-b-black'],
    ['beside the box', 'ring-2 ring-red-500'],
  ])('is not when the border is one %s', async (_, hero) => {
    const { contract, design, compare } = await linked(page());
    const { doc } = parse(design, { mode: 'strict' });
    set(HEADER, { stroke: '#fb2c36', strokeWidth: 2 })(
      doc,
      (key) =>
        Object.entries(contract.nodes).find(([, n]) => n.frameKey === key)![0],
    );
    const report = compare(print(doc), await capture(page({ hero })));
    expect(report.notCarried.map((n) => n.what)).toEqual([
      'the border was added',
    ]);
  });
});
