import fc from 'fast-check';
import {
  emptyDocument,
  withNode,
  type CrystalDocument,
} from '@repo/crystal-format';
import { node } from '../../_fixtures';

/** Layer names, including ones that spell (part of) an Inception control marker. */
const nameArb = fc.constantFrom(
  'Card',
  '<|cursor|>',
  'a <| b',
  '<|edit_diff_history|>',
  'x|>y',
);

/** One page, one frame with 1..8 rect children in a row, 0..3 loose roots; ids unique, names drawn. */
export const rowDocumentArb: fc.Arbitrary<CrystalDocument> = fc
  .tuple(fc.integer({ min: 1, max: 8 }), fc.integer({ min: 0, max: 3 }))
  .chain(([children, loose]) =>
    fc.tuple(
      fc.constant(children),
      fc.constant(loose),
      fc.array(nameArb, {
        minLength: 1 + children + loose,
        maxLength: 1 + children + loose,
      }),
    ),
  )
  .map(([children, loose, names]) => {
    let doc: CrystalDocument = {
      ...emptyDocument(),
      pages: [{ id: 'p1', name: 'Home' }],
    };
    let n = 0;
    const name = (): string => names[n++]!;
    doc = withNode(
      doc,
      node(
        'f',
        'frame',
        null,
        { x: 0, y: 0, w: 120 * children, h: 100 },
        { name: name() },
      ),
    );
    for (let i = 0; i < children; i += 1)
      doc = withNode(
        doc,
        node(
          `c${i}`,
          'rect',
          'f',
          { x: i * 120, y: 0, w: 100, h: 80 },
          { radius: 4, name: name() },
        ),
      );
    for (let i = 0; i < loose; i += 1)
      doc = withNode(
        doc,
        node(
          `l${i}`,
          'rect',
          null,
          { x: i * 60, y: 200, w: 50, h: 50 },
          { name: name() },
        ),
      );
    return doc;
  });

export const focusInRowArb = (doc: CrystalDocument): fc.Arbitrary<string> =>
  fc.constantFrom(...[...doc.nodes.keys()].filter((id) => id !== 'f'));

export const documentWithFocusArb: fc.Arbitrary<[CrystalDocument, string]> =
  rowDocumentArb.chain((doc) => fc.tuple(fc.constant(doc), focusInRowArb(doc)));

/** Budgets from "focus only" (everything else collapses) through partial growth to unbounded. */
export const maxCharsArb: fc.Arbitrary<number> = fc.oneof(
  fc.constant(0),
  fc.integer({ min: 0, max: 1500 }),
  fc.constant(1_000_000),
);
