import { describe, expect, it } from 'vitest';
import { parse, print } from '@repo/crystal-format';
import { check, type Report } from '../src/check';
import { designState } from '../src/design';
import { designFollowsCode } from '../src/follow';
import { applyEdits, reagree } from '../src/sync';
import { verifyPlan } from '../src/verify';
import {
  connected,
  designOf,
  layerAt,
  linked,
  pageSources,
  planned,
  PLANS,
} from './_records';
import { withPart } from './_designEdits';
import { viteHost } from './_viteProject';

/** Whole round trips of a page that is compiled and run. */

describe('a list whose records look different', () => {
  it('is no component, and nothing is written while nobody changed anything', async () => {
    const sources = pageSources({ plans: PLANS });
    const contract = await connected(sources);
    // two cards share their colour, the third has its own
    expect(contract.components).toEqual([]);
    const { plan, report } = await planned(
      contract,
      designOf(contract),
      sources,
    );
    expect(report.violations).toEqual([]);
    expect(plan).toEqual({ edits: [], agent: [], conflicts: [] });
  });

  it('is a component when only its texts differ', async () => {
    const plans = PLANS.map((p) => ({ ...p, tone: '#333333', radius: 12 }));
    const contract = await connected(pageSources({ plans }));
    expect(contract.components).toMatchObject([{ props: ['name', 'price'] }]);
  });
});

describe('a list that moved under its layers', () => {
  const [starter, studio, scale] = PLANS as [
    (typeof PLANS)[number],
    (typeof PLANS)[number],
    (typeof PLANS)[number],
  ];

  it('is not written to by a layer that shows another record now', async () => {
    const contract = await connected(pageSources({ plans: PLANS }));
    // two records of one price change places, and the design follows
    const swapped = pageSources({ plans: [starter, scale, studio] });
    const seen = await planned(contract, designOf(contract), swapped);
    const agreed = reagree(
      contract,
      {
        ...seen.report,
        items: seen.report.items.map((i) => ({
          ...i,
          verdict: i.verdict === 'code-ahead' ? 'agreed' : i.verdict,
        })),
      },
      swapped,
    );
    const second = layerAt(agreed, 'main/article2/p1');
    const { plan } = await planned(
      agreed,
      designOf(agreed, { [second]: { text: '$30' } }),
      swapped,
    );
    expect(plan.edits).toEqual([]);
    expect(plan.agent).toMatchObject([{ node: second, to: '$30' }]);
    expect(plan.agent[0]!.why).toMatch(/shows Scale where .* says Studio/);
  });

  it('takes the change of a record that stayed where it was', async () => {
    const contract = await connected(pageSources({ plans: PLANS }));
    const sources = pageSources({ plans: [studio, starter, scale] });
    const third = layerAt(contract, 'main/article3/p1');
    const { plan } = await planned(
      contract,
      designOf(contract, { [third]: { text: '$96' } }),
      sources,
    );
    expect(plan.agent).toEqual([]);
    expect(applyEdits(sources, plan.edits).get('src/main.tsx')).toBe(
      pageSources({
        plans: [studio, starter, { ...scale, price: '$96' }],
      }).get('src/main.tsx'),
    );
  });

  it('does not write to a new record of the name it knows', async () => {
    const contract = await connected(pageSources({ plans: PLANS }));
    // every record got a field, and a new one was put in the place of one
    const [first, second, third] = PLANS.map((p) => ({ ...p, extra: true }));
    const added = { ...studio, mark: 4, price: '$0' };
    const sources = pageSources({ plans: [first!, added, second!, third!] });
    const card = layerAt(contract, 'main/article2');
    const { token } = contract.bindings.find(
      (b) => b.node === card && b.attr === 'fill',
    )!;
    const { plan, frame } = await planned(
      contract,
      designOf(contract, {}, { [token!]: '#0f766e' }),
      sources,
    );
    const { plan: safe } = await verifyPlan(
      contract,
      plan,
      { sources, frame },
      viteHost(sources),
    );
    // the layer is over the new record now, and its colour is in the other one
    expect(safe.edits).toEqual([]);
    expect(safe.agent).toMatchObject([{ to: '#0f766e' }]);
  });
});

describe('a card taken out of the design', () => {
  const plans = PLANS.map((p) => ({ ...p, tone: '#333333', radius: 12 }));
  const sources = pageSources({ plans });
  const instanceOf = (name: string) =>
    new RegExp(`<Instance [^>]*"name":"${name}"[^>]*/>`);

  const other =
    '<ComponentSet id="other" name="Other" x={0} y={900} w={100} h={100} axes={[]} defaultVariant="other-1" propDefs={[]}><Variant id="other-1" name="Default" x={0} y={0} w={90} h={90} variant={{}}></Variant></ComponentSet>';
  const TAKEN: Array<[string, (card: string) => string]> = [
    ['deleted', (card: string) => card.replace(/.*/s, '')],
    [
      'shown by another component',
      (card: string) =>
        card
          .replace(/ofSet="[^"]*"/, 'ofSet="other"')
          .replace(/ of="[^"]*"/, ' of="other-1"')
          .replace(/ props=\{\{.*?\}\}/, ''),
    ],
    [
      'detached',
      (card: string) =>
        card
          .replace('<Instance', '<Frame')
          .replace(/ of(Set)?="[^"]*"/g, '')
          .replace(/ props=\{\{.*?\}\}/, ''),
    ],
  ];
  /** The design with that done to the "Studio" card. */
  const taken = (design: string, change: (card: string) => string) =>
    withPart(
      design.replace(instanceOf('Studio'), change),
      '<Page ',
      '>',
      (page) => page + other,
    );

  it.each(TAKEN)('keeps its record in the code when %s', async (_, change) => {
    const { contract, design } = await linked(sources);
    expect(design).toMatch(instanceOf('Studio'));
    // and the first card costs something now
    const text = taken(design, change).replace('"price":"$0"', '"price":"$9"');
    const { frame, plan, report } = await planned(
      contract,
      designState(text, contract),
      sources,
    );
    const { plan: safe, refused } = await verifyPlan(
      contract,
      plan,
      { sources, frame },
      viteHost(sources),
    );
    expect(refused).toEqual([]);
    expect(safe.agent).toEqual([]);
    expect(applyEdits(sources, safe.edits).get('src/main.tsx')).toBe(
      pageSources({
        plans: plans.map((p, i) => (i === 0 ? { ...p, price: '$9' } : p)),
      }).get('src/main.tsx'),
    );
    expect(report.notCarried).toHaveLength(1);
  });

  it.each(
    TAKEN.flatMap(([how, change]) =>
      [false, true].map(
        (follows) =>
          [
            how,
            follows ? 'follows the code' : 'is applied',
            change,
            follows,
          ] as const,
      ),
    ),
  )(
    'keeps what a developer made of it when %s and the design %s, once it is back',
    async (_, _then, change, follows) => {
      const { contract, design } = await linked(sources);
      const theirs = pageSources({
        plans: plans.map((p) =>
          p.name === 'Studio' ? { ...p, name: 'Estudio' } : p,
        ),
      });
      const without = taken(design, change);
      const seen = await planned(
        contract,
        designState(without, contract),
        theirs,
      );
      expect(seen.plan.edits).toEqual([]);
      const now = follows
        ? print(
            designFollowsCode(
              parse(without, { mode: 'strict' }).doc,
              contract,
              seen.report,
            ),
          )
        : without;
      const claims = designState(now, contract);
      const agreed = reagree(
        contract,
        check(contract, claims, seen.frame, theirs),
        theirs,
      );
      const names = ({ items }: Report) =>
        items
          .filter((i) => i.attr === 'text' && i.code === 'Estudio')
          .map((i) => i.verdict);
      // while the card is away its change waits, and it is still told
      const away = check(agreed, claims, seen.frame, theirs);
      expect(names(away)).toEqual(['code-ahead']);

      // the person takes it back: the code is ahead, and nothing is written over it
      const back = await planned(agreed, designState(design, agreed), theirs);
      expect(names(back.report)).toEqual(['code-ahead']);
      expect(back.plan).toEqual({ edits: [], agent: [], conflicts: [] });
    },
  );
});
