import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { applyPatchToModel } from '../../../src/diff/applyToModel';
import { merge3 } from '../../../src/diff/merge3';
import { documentEquals } from '../../../src/model/document';
import {
  PROPERTY_TIMEOUT_MS,
  disjointScopes,
  documentArb,
  mutatedDocumentArb,
} from '../../text/invariants/_arbitraries';

/** A base and two mutations of it that touch DISJOINT node subtrees and token sets. */
const disjointArb = documentArb
  .filter((a) => disjointScopes(a).every((scope) => scope.scopeRoots.size > 0))
  .chain((a) => {
    const [ours, theirs] = disjointScopes(a);
    return fc.tuple(
      fc.constant(a),
      mutatedDocumentArb(a, { idPrefix: 'x_', scope: ours, maxEdits: 12 }),
      mutatedDocumentArb(a, { idPrefix: 'y_', scope: theirs, maxEdits: 12 }),
    );
  });

it.prop(
  [
    disjointArb,
    fc.constantFrom('ours', 'theirs') as fc.Arbitrary<'ours' | 'theirs'>,
  ],
  { numRuns: 200 },
)(
  'disjoint edits commute: x rebased onto y equals y rebased onto x, with no conflicts',
  ([a, x, y], sameAttr) => {
    const xOntoY = merge3(a, x, y, { sameAttr });
    const yOntoX = merge3(a, y, x, { sameAttr });
    expect(xOntoY.conflicts).toEqual([]);
    expect(yOntoX.conflicts).toEqual([]);
    expect(
      documentEquals(
        applyPatchToModel(y, xOntoY.patch),
        applyPatchToModel(x, yOntoX.patch),
      ),
    ).toBe(true);
  },
  PROPERTY_TIMEOUT_MS,
);

const derivedArb = documentArb.chain((a) =>
  fc.tuple(fc.constant(a), mutatedDocumentArb(a)),
);

it.prop([derivedArb], { numRuns: 200 })(
  'theirs = base: rebasing ours onto the untouched base reproduces ours',
  ([a, x]) => {
    const result = merge3(a, x, a, { sameAttr: 'theirs' });
    expect(result.conflicts).toEqual([]);
    expect(documentEquals(applyPatchToModel(a, result.patch), x)).toBe(true);
  },
  PROPERTY_TIMEOUT_MS,
);

it.prop([derivedArb], { numRuns: 200 })(
  'ours = base: rebasing no change onto theirs reproduces theirs',
  ([a, y]) => {
    const result = merge3(a, a, y, { sameAttr: 'ours' });
    expect(result.conflicts).toEqual([]);
    expect(documentEquals(applyPatchToModel(y, result.patch), y)).toBe(true);
  },
  PROPERTY_TIMEOUT_MS,
);
