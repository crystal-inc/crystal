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

/** A layout result for some of the document's nodes: anything a projection could report. */
const resolvedArb = (doc: CrystalDocument) =>
  fc
    .subarray([...doc.nodes.keys()])
    .chain((ids) =>
      fc.tuple(
        ...ids.map((id) =>
          fc
            .record({ x: coordinate, y: coordinate, width: size, height: size })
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
  'every printed box is the resolved one, in hundredths, wherever the stored one differs',
  ([doc, boxes]) => {
    const read = echoOf(withShownGeometry(doc, shownGeometry(doc, boxes)));
    for (const [id, box] of boxes) {
      const attrs = read.nodes.get(id)!.attrs;
      const stored = doc.nodes.get(id)!.attrs;
      for (const [field, value] of [
        ['x', box.x],
        ['y', box.y],
        ['w', box.width],
        ['h', box.height],
      ] as const)
        expect(Math.abs((attrs[field] as number) - value)).toBeLessThan(
          Math.abs((stored[field] as number) - value) < 0.01 ? 0.01 : 0.0051,
        );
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
