import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import {
  buildPageStripEntries,
  flattenPageStrip,
} from '../../../src/design-document/pageStripOrder';
import { groupArb, pagesArb } from './_pageStripArbitraries';

const scenarioArb = fc.integer({ min: 0, max: 2 }).chain((groupCount) =>
  fc.tuple(groupArb('g1'), groupArb('g2')).chain((bothGroups) => {
    const groups = bothGroups.slice(0, groupCount);
    return fc.record({
      groups: fc.constant(groups),
      pages: pagesArb(groups.map((group) => group.id)),
    });
  }),
);

describe('page strip ordering', () => {
  it.prop([scenarioArb])(
    'keeps every page exactly once',
    ({ groups, pages }) => {
      const flat = flattenPageStrip(buildPageStripEntries(pages, groups));

      expect(new Set(flat.map((page) => page.id)).size).toBe(flat.length);
      expect(flat.length).toBe(pages.length);
    },
  );

  it.prop([scenarioArb])(
    'keeps every group contiguous',
    ({ groups, pages }) => {
      const flat = flattenPageStrip(buildPageStripEntries(pages, groups));

      for (const group of groups) {
        const positions = flat
          .map((page, index) => (page.groupId === group.id ? index : -1))
          .filter((index) => index !== -1);
        if (positions.length === 0) continue;
        expect(positions[positions.length - 1]! - positions[0]! + 1).toBe(
          positions.length,
        );
      }
    },
  );

  it.prop([scenarioArb])(
    'returns the same order for equivalent input permutations',
    ({ groups, pages }) => {
      const once = flattenPageStrip(buildPageStripEntries(pages, groups)).map(
        (page) => page.id,
      );
      const twice = flattenPageStrip(
        buildPageStripEntries([...pages].reverse(), groups),
      ).map((page) => page.id);

      expect(twice).toEqual(once);
    },
  );
});
