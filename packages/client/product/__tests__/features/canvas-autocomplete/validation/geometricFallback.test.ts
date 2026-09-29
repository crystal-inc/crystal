import { describe, expect, it } from 'vitest';
import {
  emptyDocument,
  withNode,
  type CrystalDocument,
} from '@repo/crystal-format';
import { node } from '../_fixtures';
import { buildInsertRequest } from '@/features/canvas-autocomplete/window/buildInsertRequest';
import { geometricFallback } from '@/features/canvas-autocomplete/validation/geometricFallback';

function cards(
  points: readonly number[],
  order = points.map((_, index) => index),
): CrystalDocument {
  let doc: CrystalDocument = {
    ...emptyDocument(),
    pages: [{ id: 'p1', name: 'Cards' }],
  };
  doc = withNode(
    doc,
    node('frame', 'frame', null, { x: 0, y: 0, w: 800, h: 200 }),
  );
  for (const index of order)
    doc = withNode(
      doc,
      node(
        `card-${index}`,
        'rect',
        'frame',
        {
          x: points[index]!,
          y: 0,
          w: 100,
          h: 80,
        },
        { radius: 8 },
      ),
    );
  return doc;
}

function request(doc: CrystalDocument, focusId: string) {
  return buildInsertRequest(doc, {
    pageId: 'p1',
    focusIds: [focusId],
    maxChars: 100_000,
  })!;
}

describe('geometric fallback after the model abstains', () => {
  it('fills one obvious missing slot between sibling cards', () => {
    const result = geometricFallback(
      request(cards([0, 120, 360]), 'card-1'),
      new Set(),
    );
    expect(result?.kind).toBe('patch');
    if (result?.kind !== 'patch') return;
    expect(result.patch).toEqual([
      expect.objectContaining({
        op: 'add',
        index: 2,
        node: expect.objectContaining({
          parentId: 'frame',
          attrs: expect.objectContaining({ x: 240, y: 0, radius: 8 }),
        }),
      }),
    ]);
  });

  it('continues the visible end even when layer order is different', () => {
    const result = geometricFallback(
      request(cards([0, 120, 240], [2, 0, 1]), 'card-2'),
      new Set(),
    );
    expect(result?.kind).toBe('patch');
    if (result?.kind !== 'patch') return;
    expect(result.patch).toEqual([
      expect.objectContaining({
        op: 'add',
        index: 1,
        node: expect.objectContaining({
          parentId: 'frame',
          attrs: expect.objectContaining({ x: 360, y: 0 }),
        }),
      }),
    ]);
  });

  it('abstains without three matching peers or with no room in a clipped frame', () => {
    const one = cards([37]);
    expect(geometricFallback(request(one, 'card-0'), new Set())).toBeNull();
    const full = cards([0, 120, 240]);
    const frame = full.nodes.get('frame')!;
    const clipped = withNode(full, {
      ...frame,
      attrs: { ...frame.attrs, w: 340 },
    });
    expect(geometricFallback(request(clipped, 'card-2'), new Set())).toBeNull();
  });
});
