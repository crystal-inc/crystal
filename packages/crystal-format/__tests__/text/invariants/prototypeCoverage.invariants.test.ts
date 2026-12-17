import { fc } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';
import { diff } from '../../../src/diff/diff';
import { print } from '../../../src/text/print';
import {
  PROPERTY_TIMEOUT_MS,
  documentArb,
  mutatedDocumentArb,
} from './_arbitraries';

/**
 * Guards the generators the round-trip, diff, merge3 and applyPatch properties run on:
 * if they stopped producing `prototype`, every one of those properties would still pass
 * — vacuously — for the attribute. A fixed seed keeps this deterministic and cheap.
 */
describe('generated documents exercise prototype', () => {
  it(
    'documentArb produces nodes carrying a prototype, printed as prototype=',
    () => {
      const docs = fc.sample(documentArb, { numRuns: 200, seed: 20261118 });
      const withPrototype = docs.filter((doc) =>
        [...doc.nodes.values()].some(
          (node) => node.attrs.prototype !== undefined,
        ),
      );
      expect(withPrototype.length).toBeGreaterThan(0);
      expect(
        withPrototype.some((doc) => print(doc).includes('prototype=')),
      ).toBe(true);
    },
    PROPERTY_TIMEOUT_MS,
  );

  it(
    'mutatedDocumentArb yields patches with a set op touching prototype',
    () => {
      const pairs = fc.sample(
        documentArb.chain((a) =>
          fc.tuple(fc.constant(a), mutatedDocumentArb(a)),
        ),
        { numRuns: 200, seed: 20261118 },
      );
      const touches = pairs.filter(([a, b]) =>
        diff(a, b).some(
          (op) =>
            op.op === 'set' &&
            ('prototype' in op.attrs || op.unset.includes('prototype')),
        ),
      );
      expect(touches.length).toBeGreaterThan(0);
    },
    PROPERTY_TIMEOUT_MS,
  );
});
