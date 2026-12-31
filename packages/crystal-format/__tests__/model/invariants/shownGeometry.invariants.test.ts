import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { applyPatchToModel } from '../../../src/diff/applyToModel';
import { diff } from '../../../src/diff/diff';
import { merge3 } from '../../../src/diff/merge3';
import { documentEquals } from '../../../src/model/document';
import {
  restoreShownGeometry,
  shownGeometry,
  withShownGeometry,
  type ResolvedBox,
} from '../../../src/model/shownGeometry';
import type { CrystalDocument } from '../../../src/model/types';
import { parse } from '../../../src/text/parse';
import { print } from '../../../src/text/print';
import {
  PROPERTY_TIMEOUT_MS,
  documentArb,
  mutatedDocumentArb,
} from '../../text/invariants/_arbitraries';

const coordinate = fc.double({ min: -5000, max: 5000, noNaN: true });
const size = fc.double({ min: 0, max: 5000, noNaN: true });

type Field = 'x' | 'y' | 'w' | 'h';

/** `stored` as a projection built through the write path holds it: whole, an extent at least 1. */
const snapped = (field: Field, stored: number): number => {
  const whole = Math.round(stored);
  const isExtent = field === 'w' || field === 'h';
  return isExtent && stored > 0 ? Math.max(1, whole) : whole;
};

const resolvedField = (
  doc: CrystalDocument,
  id: string,
  field: Field,
  laidOut: fc.Arbitrary<number>,
) =>
  fc.oneof(
    { weight: 3, arbitrary: laidOut },
    {
      weight: 1,
      arbitrary: fc.constant(
        snapped(field, doc.nodes.get(id)!.attrs[field] as number),
      ),
    },
  );

/**
 * A layout result for some of the document's nodes: anything a projection could report. Often
 * the stored value only snapped to whole pixels, which arbitrary numbers almost never hit.
 */
const resolvedArb = (doc: CrystalDocument) =>
  fc
    .subarray([...doc.nodes.keys()])
    .chain((ids) =>
      fc.tuple(
        ...ids.map((id) =>
          fc
            .record({
              x: resolvedField(doc, id, 'x', coordinate),
              y: resolvedField(doc, id, 'y', coordinate),
              width: resolvedField(doc, id, 'w', size),
              height: resolvedField(doc, id, 'h', size),
            })
            .map((box) => [id, box] as const),
        ),
      ),
    )
    .map((entries) => new Map<string, ResolvedBox>(entries));

const shownArb = documentArb.chain((doc) =>
  fc.tuple(fc.constant(doc), resolvedArb(doc)),
);

const echoOf = (doc: CrystalDocument): CrystalDocument => {
  const result = parse(print(doc), { mode: 'strict' });
  expect(result.diagnostics).toEqual([]);
  return result.doc;
};

it.prop([shownArb], { numRuns: 200 })(
  'every printed box is the resolved one, in hundredths, or the stored one where it was only snapped',
  ([doc, boxes]) => {
    const read = echoOf(withShownGeometry(doc, shownGeometry(doc, boxes)));
    for (const [id, box] of boxes) {
      const attrs = read.nodes.get(id)!.attrs;
      const storedAttrs = doc.nodes.get(id)!.attrs;
      for (const [field, value] of [
        ['x', box.x],
        ['y', box.y],
        ['w', box.width],
        ['h', box.height],
      ] as const) {
        const stored = storedAttrs[field] as number;
        if (value === snapped(field, stored)) {
          expect(attrs[field]).toBe(stored);
          continue;
        }
        expect(Math.abs((attrs[field] as number) - value)).toBeLessThan(
          Math.abs(stored - value) < 0.01 ? 0.01 : 0.0051,
        );
      }
    }
  },
  PROPERTY_TIMEOUT_MS,
);

it.prop([shownArb], { numRuns: 200 })(
  'writing back an unchanged read is no change',
  ([doc, boxes]) => {
    const shown = shownGeometry(doc, boxes);
    const restored = restoreShownGeometry(
      doc,
      echoOf(withShownGeometry(doc, shown)),
      shown,
      () => true,
    );
    expect(diff(doc, restored)).toEqual([]);
  },
  PROPERTY_TIMEOUT_MS,
);

it.prop(
  [
    shownArb.chain(([doc, boxes]) =>
      fc.tuple(fc.constant(doc), fc.constant(boxes), mutatedDocumentArb(doc)),
    ),
  ],
  { numRuns: 150 },
)(
  'an unchanged read merged over concurrent edits leaves them exactly as they are',
  ([doc, boxes, theirs]) => {
    const shown = shownGeometry(doc, boxes);
    const restored = restoreShownGeometry(
      doc,
      echoOf(withShownGeometry(doc, shown)),
      shown,
      () => true,
    );
    const merged = merge3(doc, restored, theirs, { sameAttr: 'ours' });
    expect(merged.conflicts).toEqual([]);
    expect(
      documentEquals(applyPatchToModel(theirs, merged.patch), theirs),
    ).toBe(true);
  },
  PROPERTY_TIMEOUT_MS,
);
