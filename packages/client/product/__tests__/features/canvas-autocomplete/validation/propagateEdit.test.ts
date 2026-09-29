import { describe, expect, it } from 'vitest';
import {
  emptyDocument,
  withNode,
  type CrystalDocument,
} from '@repo/crystal-format';
import { node } from '../_fixtures';
import {
  buildEditRequest,
  CURSOR_MARKER,
} from '@/features/canvas-autocomplete/window/buildEditRequest';
import { admitCompletion } from '@/features/canvas-autocomplete/validation/admitCompletion';

function editedRow(count: number): CrystalDocument {
  let doc: CrystalDocument = {
    ...emptyDocument(),
    pages: [{ id: 'p1', name: 'Cards' }],
  };
  doc = withNode(
    doc,
    node('frame', 'frame', null, { x: 0, y: 0, w: count * 120, h: 100 }),
  );
  for (let i = 0; i < count; i++)
    doc = withNode(
      doc,
      node(
        `card-${i}`,
        'rect',
        'frame',
        { x: i * 120, y: 0, w: 100, h: 80 },
        { name: 'Card', radius: i === 0 ? 12 : 8 },
      ),
    );
  return doc;
}

describe('style propagation from an explicit user edit', () => {
  for (const count of [5, 30]) {
    it(`completes an equivalent ${count}-card group when the model edits only one peer`, () => {
      const request = buildEditRequest(editedRow(count), {
        pageId: 'p1',
        focusIds: ['card-0'],
        cursorAfterId: 'card-0',
        editHistory: ['radius 8 → 12'],
        intent: { nodeId: 'card-0', attr: 'radius', before: 8, after: 12 },
        maxChars: 100_000,
      })!;
      const response = request.region
        .replace(CURSOR_MARKER, '')
        .replace('radius={8}', 'radius={12}');
      const verdict = admitCompletion(
        request,
        { text: response, finishReason: 'stop' },
        new Set(['card-0:radius']),
      );
      expect(verdict.kind).toBe('patch');
      if (verdict.kind !== 'patch') return;
      const ids = verdict.patch.flatMap((op) =>
        op.op === 'set' && op.attrs.radius === 12 ? [op.id] : [],
      );
      expect(ids).toEqual(
        Array.from({ length: count - 1 }, (_, i) => `card-${i + 1}`),
      );
      expect(
        verdict.patch.every(
          (op) => op.op === 'set' && Object.keys(op.attrs).join() === 'radius',
        ),
      ).toBe(true);
    });
  }
});
