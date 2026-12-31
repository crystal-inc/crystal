import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { applyPatchToModel } from '../../../src/diff/applyToModel';
import { diff } from '../../../src/diff/diff';
import { documentEquals } from '../../../src/model/document';
import {
  PROPERTY_TIMEOUT_MS,
  documentArb,
  mutatedDocumentArb,
} from '../../text/invariants/_arbitraries';

it.prop([documentArb], { numRuns: 100 })(
  'diff(doc, doc) is empty',
  (doc) => {
    expect(diff(doc, doc)).toEqual([]);
  },
  PROPERTY_TIMEOUT_MS,
);

it.prop([documentArb, documentArb], { numRuns: 150 })(
  'applyPatchToModel(a, diff(a, b)) equals b',
  (a, b) => {
    expect(documentEquals(applyPatchToModel(a, diff(a, b)), b)).toBe(true);
  },
  PROPERTY_TIMEOUT_MS,
);

it.prop([fc.tuple(documentArb, documentArb)], { numRuns: 60 })(
  'diff is minimal: no op is a no-op against a',
  ([a, b]) => {
    for (const op of diff(a, b)) {
      if (op.op === 'set')
        expect(Object.keys(op.attrs).length + op.unset.length).toBeGreaterThan(
          0,
        );
    }
  },
  PROPERTY_TIMEOUT_MS,
);

/** `b` DERIVED from `a` by edits, so the two share most ids: the case `diff` exists for. */
const relatedPairArb = documentArb.chain((a) =>
  fc.tuple(fc.constant(a), mutatedDocumentArb(a)),
);

it.prop([relatedPairArb], { numRuns: 300 })(
  'applyPatchToModel(a, diff(a, b)) equals b for b derived from a',
  ([a, b]) => {
    expect(documentEquals(applyPatchToModel(a, diff(a, b)), b)).toBe(true);
  },
  PROPERTY_TIMEOUT_MS,
);

it.prop([relatedPairArb], { numRuns: 150 })(
  'diff of a derived pair is minimal: no op is a no-op against a',
  ([a, b]) => {
    for (const op of diff(a, b)) {
      if (op.op === 'set')
        expect(Object.keys(op.attrs).length + op.unset.length).toBeGreaterThan(
          0,
        );
    }
  },
  PROPERTY_TIMEOUT_MS,
);

it.prop([relatedPairArb], { numRuns: 200 })(
  'the nodes two documents share make no difference to their diff',
  ([a, b]) => {
    const nodes = new Map([...b.nodes].map(([id, node]) => [id, { ...node }]));
    expect(diff(a, b)).toEqual(diff(a, { ...b, nodes }));
  },
  PROPERTY_TIMEOUT_MS,
);
