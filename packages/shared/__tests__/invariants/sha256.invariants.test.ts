import fc from 'fast-check';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { sha256 } from '../../src/canonicalJson';

const reference = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex');

describe('sha256', () => {
  it('agrees with node:crypto on arbitrary bytes', () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 1024 }), (bytes) => {
        expect(sha256(bytes)).toBe(reference(bytes));
      }),
      { numRuns: 2000 },
    );
  });

  it('agrees with node:crypto on the UTF-8 encoding of arbitrary text', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 512 }), (text) => {
        expect(sha256(text)).toBe(reference(new TextEncoder().encode(text)));
      }),
      { numRuns: 2000 },
    );
  });
});
