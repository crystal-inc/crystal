import { describe, expect, it } from 'vitest';
import { applyEdits, reagree } from '../src/sync';
import {
  connected,
  designOf,
  layerAt,
  pageSources,
  planned,
  PLANS,
} from './_records';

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
});
