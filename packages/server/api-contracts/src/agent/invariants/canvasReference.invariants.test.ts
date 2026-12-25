import { expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import {
  canvasReference,
  referenceMatches,
  splitCanvasReferences,
} from '../canvasReference';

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

/** The regular expression the scanner replaced: the reading it must keep. */
const REFERENCE = /\[((?:\\[\\[\]]|[^\\[\]\n])+)\]\(crystal-node:([^\s()]+)\)/g;

it.prop({
  text: fc
    .array(
      fc.constantFrom(
        '[',
        ']',
        '\\',
        '(',
        ')',
        '\n',
        ' ',
        'a',
        '](crystal-node:',
      ),
      { maxLength: 60 },
    )
    .map((parts) => parts.join('')),
})('finds exactly the references the regular expression found', ({ text }) => {
  expect([...referenceMatches(text)]).toEqual(
    [...text.matchAll(REFERENCE)].map((match) => ({
      index: match.index,
      end: match.index + match[0].length,
      label: match[1],
      encodedReference: match[2],
    })),
  );
});
