import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { resolveFromContext } from '../../../../src/tokens/resolution';
import type { Token } from '../../../../src/tokens/types';

const TAGS = new Set(['Resolved', 'Missing', 'Conflict', 'Cycle', 'Invalid']);

function numberToken(name: string, source: string): Token {
  return { name, type: 'number', value: { type: 'number', source } };
}

describe('total token resolution invariants', () => {
  it('terminates for arbitrary reference graphs with one declared result tag', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 15 }), {
          minLength: 1,
          maxLength: 16,
        }),
        (targets) => {
          const context = new Map<string, Token>();
          targets.forEach((target, index) => {
            const name = `v${index}`;
            const source =
              target === index
                ? String(index)
                : `{v${target % targets.length}}`;
            context.set(name, numberToken(name, source));
          });

          const result = resolveFromContext('v0', context) as unknown as {
            kind?: string;
          };
          expect(TAGS.has(result.kind ?? '')).toBe(true);
        },
      ),
      { numRuns: 100 },
    );
  });
});
