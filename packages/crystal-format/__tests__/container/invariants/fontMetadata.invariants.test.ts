import { it } from '@fast-check/vitest';
import fc from 'fast-check';
import { expect } from 'vitest';
import type { WorkspaceFontResource } from '@repo/workspace';
import { pack, unpack } from '../../../src/container/container';

const font = fc.record({
  id: fc.constant('font-1'),
  family: fc.string({ minLength: 1, maxLength: 40 }),
  weight: fc.integer({ min: 100, max: 900 }),
  italic: fc.boolean(),
  bytes: fc.uint8Array({ minLength: 1, maxLength: 100 }),
  subsetTag: fc.string({ maxLength: 30 }),
  unicodeRanges: fc.array(
    fc
      .tuple(
        fc.integer({ min: 0, max: 0x10ffff }),
        fc.integer({ min: 0, max: 0x10ffff }),
      )
      .map(([a, b]) => [Math.min(a, b), Math.max(a, b)] as const),
    { maxLength: 5 },
  ),
  axes: fc.dictionary(
    fc.constantFrom('wght', 'wdth', 'opsz'),
    fc.integer({ min: 1, max: 1000 }),
  ),
  bundled: fc.boolean(),
  isFallback: fc.boolean(),
});
it.prop([font], { numRuns: 100 })(
  'preserves exact optional font metadata and bytes through pack/unpack',
  (resource: WorkspaceFontResource) => {
    const result = unpack(
      pack({ text: 'x', images: new Map(), fonts: [resource] }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw Error(result.error);
    expect(result.bundle.fonts).toEqual([resource]);
  },
);
