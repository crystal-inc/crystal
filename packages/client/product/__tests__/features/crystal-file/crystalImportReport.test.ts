import { describe, expect, it } from 'vitest';
import {
  emptyDocument,
  withNode,
  type CrystalDocument,
} from '@repo/crystal-format';
import {
  applyRejectionWarnings,
  countRoundedGeometry,
  parseErrorMessage,
  roundedGeometryWarning,
} from '@/features/crystal-file/crystalImportReport';

const node = (id: string, type: 'rect' | 'line', box: Record<string, number>) =>
  ({
    id,
    type,
    pageId: 'p1',
    parentId: null,
    attrs: { name: id, ...box },
    text: null,
  }) as const;
let doc: CrystalDocument = {
  ...emptyDocument(),
  pages: [{ id: 'p1', name: 'Home' }],
};
doc = withNode(doc, node('a', 'rect', { x: 12.5, y: 0, w: 100, h: 40.25 }));
doc = withNode(doc, node('l', 'line', { x: 0.5, y: 0.5, w: 10, h: 0 }));

describe('crystal import report', () => {
  it('counts fractional geometry only on types the engine rounds', () => {
    expect(countRoundedGeometry(doc)).toBe(2);
    expect(roundedGeometryWarning(2)).toEqual({
      feature: 'Geometry',
      reason: '2 fractional position/size values were rounded to whole pixels.',
    });
    expect(roundedGeometryWarning(1)).toEqual({
      feature: 'Geometry',
      reason: '1 fractional position/size value was rounded to whole pixels.',
    });
    expect(roundedGeometryWarning(0)).toBeNull();
  });

  it('turns apply rejections into warnings and parse diagnostics into one message', () => {
    expect(
      applyRejectionWarnings([
        {
          op: { op: 'remove', id: 'x' },
          id: 'x',
          reason: 'missing-node',
          message: 'no such node',
        },
      ]),
    ).toEqual([
      { nodeId: 'x', feature: 'Import', reason: 'missing-node: no such node' },
    ]);
    expect(
      parseErrorMessage([
        { code: 'syntax', message: 'unexpected <', line: 3, column: 5 },
        { code: 'unknown-tag', message: 'Foo', line: 4, column: 1 },
      ]),
    ).toBe(
      '2 problems in design.crystal — syntax: unexpected < @ 3:5; unknown-tag: Foo @ 4:1',
    );
  });
});
