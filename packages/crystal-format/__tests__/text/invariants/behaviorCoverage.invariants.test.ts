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
 * if they stopped producing `behavior`, every one of those properties would still pass
 * — vacuously — for the attribute. A fixed seed keeps this deterministic and cheap.
 */
describe('generated documents exercise behavior', () => {
  it(
    'documentArb produces nodes carrying behavior entries, printed as behavior=',
    () => {
      const docs = fc.sample(documentArb, { numRuns: 200, seed: 20261017 });
      const withBehavior = docs.filter((doc) =>
        [...doc.nodes.values()].some(
          (node) =>
            Array.isArray(node.attrs.behavior) &&
            node.attrs.behavior.length > 0,
        ),
      );
      expect(withBehavior.length).toBeGreaterThan(0);
      expect(withBehavior.some((doc) => print(doc).includes('behavior='))).toBe(
        true,
      );
    },
    PROPERTY_TIMEOUT_MS,
  );

  it(
    'mutatedDocumentArb yields patches with a set op touching behavior',
    () => {
      const pairs = fc.sample(
        documentArb.chain((a) =>
          fc.tuple(fc.constant(a), mutatedDocumentArb(a)),
        ),
        { numRuns: 200, seed: 20261017 },
      );
      const touches = pairs.filter(([a, b]) =>
        diff(a, b).some(
          (op) =>
            op.op === 'set' &&
            ('behavior' in op.attrs || op.unset.includes('behavior')),
        ),
      );
      expect(touches.length).toBeGreaterThan(0);
    },
    PROPERTY_TIMEOUT_MS,
  );
});
