import { expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import { canvasReference, splitCanvasReferences } from '../canvasReference';

const identifier = fc
  .array(fc.constantFrom(...Array.from('abcXYZ012,?&%+ /()[]ż😀')), {
    minLength: 1,
    maxLength: 32,
  })
  .map((parts) => parts.join(''));
it.prop({
  nodeIds: fc.array(identifier, { minLength: 1, maxLength: 5 }),
  documentId: identifier,
  pageId: identifier,
  scoped: fc.boolean(),
})(
  'round-trips node identity and optional workspace/page identity without mixing URL separators',
  ({ nodeIds, documentId, pageId, scoped }) => {
    const reference = {
      label: 'Selection [test]',
      nodeIds,
      ...(scoped ? { source: { documentId, pageId } } : {}),
    };
    expect(splitCanvasReferences(canvasReference(reference))).toEqual([
      reference,
    ]);
  },
);
