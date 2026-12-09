import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import { WorkspaceTesting } from '../../../src/testing';

const moveArb = fc.record({
  pageAt: fc.nat({ max: 5 }),
  intoGroupAt: fc.option(fc.nat({ max: 2 }), { nil: null }),
  anchorAt: fc.option(fc.nat({ max: 5 }), { nil: null }),
});

describe('page group moves', () => {
  it.prop([fc.array(moveArb, { maxLength: 8 })])(
    'preserve total page membership, contiguity, and non-empty groups',
    async (moves) => {
      const doc = await WorkspaceTesting.open({
        workspaceId: `test-${crypto.randomUUID()}`,
      });
      try {
        const a = doc.addPage('A');
        const b = doc.addPage('B');
        doc.addPage('C');
        doc.addPageGroup('G1', 'blue', [a, b]);

        for (const move of moves) {
          const pages = doc.getPages();
          const groups = doc.getPageGroups();
          const page = pages[move.pageAt % pages.length];
          if (!page) continue;
          const group =
            move.intoGroupAt === null || groups.length === 0
              ? undefined
              : groups[move.intoGroupAt % groups.length];
          const anchorPage =
            move.anchorAt === null
              ? undefined
              : pages[move.anchorAt % pages.length];

          doc.movePagesToGroup(
            [page.id],
            group?.id ?? null,
            anchorPage && anchorPage.id !== page.id
              ? { before: anchorPage.id }
              : null,
          );
        }

        const strip = doc.getPages();
        expect(new Set(strip.map((page) => page.id)).size).toBe(strip.length);
        expect(strip).toHaveLength(4);

        for (const group of doc.getPageGroups()) {
          const positions = strip
            .map((page, index) => (page.groupId === group.id ? index : -1))
            .filter((index) => index !== -1);
          expect(positions.length).toBeGreaterThan(0);
          expect(positions[positions.length - 1]! - positions[0]! + 1).toBe(
            positions.length,
          );
        }
      } finally {
        await doc.destroy();
      }
    },
  );
});
