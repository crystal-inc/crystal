import { beforeAll, describe, expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import type { Contract } from '../../src/contract';
import { applyEdits } from '../../src/sync';
import { verifyPlan } from '../../src/verify';
import {
  connected,
  designOf,
  layerAt,
  pageSources,
  planned,
  PLANS,
  type Page,
  type Plan,
} from '../_records';
import { viteHost } from '../_viteProject';

/**
 * Whatever a person did to the code since the design was agreed, one change in
 * the design writes exactly the constant it is about, or nothing. The program
 * is compiled and run; the truth comes from how the test wrote the records.
 */

const names = ['Starter', 'Studio', 'Scale', 'Team', 'Solo'];
const tones = ['#333333', '#c2410c'];
const plan = fc.record({
  name: fc.constantFrom(...names),
  price: fc.constantFrom('$0', '$24'),
  tone: fc.constantFrom(...tones),
  radius: fc.constantFrom(12, 16),
});
const at = fc.nat(4);

/** Ordinary edits of a list; a new record gets a mark of its own. */
const edit: fc.Arbitrary<(plans: readonly Plan[]) => readonly Plan[]> =
  fc.oneof(
    fc
      .tuple(at, plan)
      .map(([i, p]) => (plans: readonly Plan[]) => [
        ...plans.slice(0, i),
        { ...p, mark: next(plans) },
        ...plans.slice(i),
      ]),
    at.map(
      (i) => (plans: readonly Plan[]) =>
        plans.length > 1 ? plans.filter((_, j) => j !== i) : plans,
    ),
    fc.tuple(at, at).map(([i, j]) => (plans: readonly Plan[]) => {
      const out = [...plans];
      const [a, b] = [plans[i], plans[j]];
      if (a && b) [out[i], out[j]] = [b, a];
      return out;
    }),
    at.map(
      (i) => (plans: readonly Plan[]) =>
        plans.flatMap((p, j) =>
          j === i ? [p, { ...p, mark: next(plans) }] : [p],
        ),
    ),
    fc
      .tuple(at, fc.oneof(...['name', 'tone', 'radius', 'extra'].map(change)))
      .map(
        ([i, changed]) =>
          (plans: readonly Plan[]) =>
            plans.map((p, j) => (j === i ? { ...p, ...changed } : p)),
      ),
    fc.constant((plans: readonly Plan[]) =>
      plans.map((p) => ({ ...p, extra: true })),
    ),
  );

function change(field: string): fc.Arbitrary<Partial<Plan>> {
  if (field === 'extra') return fc.constant({ extra: true });
  return plan.map((p) => ({ [field]: p[field as 'name'] }));
}
const next = (plans: readonly Plan[]) =>
  Math.max(100, ...plans.map((p) => p.mark)) + 1;

/**
 * What the designer changes: a field of one card, or the token of all buttons. A
 * colour and a radius of a card are tokens: changed as one, or let go of (`own`).
 */
const wish = fc.oneof(
  fc.record({
    card: fc.nat(PLANS.length - 1),
    field: fc.constantFrom(
      { part: '', attr: 'fill', field: 'tone', value: '#0f766e' },
      { part: '', attr: 'radius', field: 'radius', value: 24 },
      { part: '/h30', attr: 'text', field: 'name', value: 'Atelier' },
      { part: '/p1', attr: 'text', field: 'price', value: '$30' },
    ),
    own: fc.oneof({ weight: 3, arbitrary: fc.constant(false) }, fc.boolean()),
  }),
  fc.constant({ card: null, field: null, own: false }),
);

describe.each(['one line', 'many lines'] as const)(
  'one design change after ordinary edits of records on %s',
  (record) => {
    let contract: Contract;
    beforeAll(async () => {
      contract = await connected(pageSources({ plans: PLANS, record }));
    });

    it.prop(
      [
        fc.array(edit, { maxLength: 3 }),
        wish,
        fc.constantFrom<Partial<Page>>(
          {},
          { head: ['const year = 2026;', '// plans'] },
          { wrapped: true },
        ),
      ],
      { numRuns: 60, seed: 800_001 },
    )(
      'writes the constant it is about, or nothing',
      async (edits, { card, field, own }, around) => {
        const plans = edits.reduce((list, f) => f(list), PLANS);
        const page: Page = { ...around, plans, record };
        const sources = pageSources(page);
        // the layers of the page as it was agreed on
        const cardKey = (i: number) => `main/article${i + 1}`;
        const layer = field && layerAt(contract, cardKey(card) + field.part);
        const token = contract.bindings.find(
          (b) => b.node === layer && b.attr === field?.attr,
        )?.token;
        const design =
          field === null
            ? designOf(contract, {}, { 'color.accent': '#0f766e' })
            : token && !own
              ? designOf(contract, {}, { [token]: String(field.value) })
              : designOf(contract, { [layer!]: { [field.attr]: field.value } });
        const { frame, plan: found } = await planned(contract, design, sources);
        const { plan: safe } = await verifyPlan(
          contract,
          found,
          { sources, frame },
          viteHost(sources),
        );
        const after = new Map([...sources, ...applyEdits(sources, safe.edits)]);

        const allowed = [sources];
        if (field === null)
          allowed.push(pageSources({ ...page, accent: '#0f766e' }));
        else if (!token || !own) {
          const [was, now] = [PLANS[card]!, plans[card]];
          // on another place now, and to be told apart from what stands here
          const moved = plans.find((p) => p.mark === was.mark);
          const text = (p: Plan) =>
            [p.name, p.price, p.tone, p.radius, p.extra ?? false].join();
          const elsewhere =
            now && moved && moved !== now && text(moved) !== text(now);
          const written = (is: (p: Plan, i: number) => boolean) =>
            pageSources({
              ...page,
              plans: plans.map((p, i) =>
                is(p, i) ? { ...p, [field.field]: field.value } : p,
              ),
            });
          if (now && !elsewhere) allowed.push(written((_, i) => i === card));
          // a token is its constant, on whatever place that record is now
          if (token && moved) allowed.push(written((p) => p === moved));
          // a record that reads just as the agreed one did is that one: nothing
          // says it is a copy, and that the original is one of the others
          for (const twin of plans.filter((p) => text(p) === text(was)))
            allowed.push(written((p) => p === twin));
          // and with that one gone or renamed, the only record of its name is it
          const [namesake, ...more] = plans.filter((p) => p.name === was.name);
          if (namesake && !more.length && moved?.name !== was.name)
            allowed.push(written((p) => p === namesake));
        }
        expect(allowed.map((m) => [...m])).toContainEqual([...after]);
      },
    );
  },
);
