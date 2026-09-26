import { describe, expect, it } from 'vitest';
import { withNode } from '@repo/crystal-format';
import { captionAnchor } from '@/features/canvas-autocomplete/preview/captionAnchor';
import type { ValidCompletion } from '@/features/canvas-autocomplete/types';
import { node, pageDocument } from './_previewFixtures';

describe('captionAnchor', () => {
  it('returns the world box of the first added node with ancestor offsets summed', () => {
    let doc = pageDocument();
    doc = withNode(doc, node('f', 'frame', null, { x: 100, y: 50, w: 400, h: 100 }));
    doc = withNode(doc, node('g', 'frame', 'f', { x: 5, y: 7, w: 200, h: 80 }));
    doc = withNode(doc, node('d', 'rect', 'g', { x: 20, y: 10, w: 30, h: 40 }));
    doc = withNode(doc, node('e', 'rect', 'g', { x: 60, y: 10, w: 30, h: 40 }));
    const completion: ValidCompletion = { kind: 'patch', patch: [], candidateDoc: doc, addedIds: ['d', 'e'], changedIds: ['f'] };
    expect(captionAnchor(completion)).toEqual({ pageId: 'p1', box: { x: 125, y: 67, w: 30, h: 40 } });
  });

  it('falls back to the first changed node and to null when there is nothing', () => {
    const doc = withNode(pageDocument(), node('a', 'rect', null, { x: 1, y: 2, w: 3, h: 4 }));
    expect(captionAnchor({ kind: 'patch', patch: [], candidateDoc: doc, addedIds: [], changedIds: ['a'] })).toEqual({
      pageId: 'p1',
      box: { x: 1, y: 2, w: 3, h: 4 },
    });
    expect(captionAnchor({ kind: 'patch', patch: [], candidateDoc: doc, addedIds: [], changedIds: [] })).toBeNull();
    expect(captionAnchor({ kind: 'patch', patch: [], candidateDoc: doc, addedIds: ['gone'], changedIds: [] })).toBeNull();
  });
});
