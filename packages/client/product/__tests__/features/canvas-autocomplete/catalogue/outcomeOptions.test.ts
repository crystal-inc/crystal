import { expect, it } from 'vitest';
import {
  consolidateOutcomes,
  type ReferenceStanding,
} from '@/features/canvas-autocomplete/catalogue/outcomeOptions';
import type { ActionOption } from '@/features/canvas-autocomplete/actionSpaceTypes';

const option = (
  id: string,
  outcomeKey: string,
  evidenceIds: string[],
  extra: Partial<ActionOption> = {},
): ActionOption => ({
  id,
  description: `Use ${id}`,
  outcomeKey,
  evidenceIds,
  compile: () => null,
  ...extra,
});
const standings: Record<string, ReferenceStanding> = {
  a: { rank: 0, sibling: true },
  b: { rank: 1, sibling: true },
  far: { rank: 20, sibling: false },
};
const standing = (id: string) => standings[id];
const nameOf = (id: string) => id.toUpperCase();

it('merges equal outcomes behind the best-ranked evidence and describes support', () => {
  const merged = consolidateOutcomes(
    [option('r2', 'radius:16', ['far']), option('r0', 'radius:16', ['a']), option('r1', 'radius:16', ['b'])],
    standing,
    nameOf,
  );
  expect(merged).toHaveLength(1);
  expect(merged[0]!.id).toBe('r0');
  expect(merged[0]!.evidenceIds).toEqual(['a', 'b', 'far']);
  expect(merged[0]!.description).toBe(
    'Use r0; derived from 3 elements (A, B, FAR)',
  );
});

it('prefers a page-wide support count supplied by the family', () => {
  const [merged] = consolidateOutcomes(
    [option('r0', 'radius:16', ['a'], { support: { siblings: 4, others: 6 } })],
    standing,
    nameOf,
  );
  expect(merged!.description).toContain('support: 4 siblings, 6 other elements (A)');
});

it('folds a preset into the matching reference outcome and ranks unsupported presets last', () => {
  const merged = consolidateOutcomes(
    [option('p8', 'radius:8', []), option('p16', 'radius:16', []), option('r0', 'radius:16', ['far']), option('r1', 'radius:4', ['a'])],
    standing,
    nameOf,
  );
  expect(merged.map((o) => o.id)).toEqual(['r1', 'r0', 'p8']);
  expect(merged[2]!.description).toBe('Use p8; support: none (preset)');
});

it('keeps the description within the 600 character contract limit', () => {
  const [merged] = consolidateOutcomes(
    [option('r0', 'k', ['a'], { description: 'x'.repeat(600) })],
    standing,
    nameOf,
  );
  expect(merged!.description).toHaveLength(600);
  expect(merged!.description.endsWith('(A)')).toBe(true);
});
