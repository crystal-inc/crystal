import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  TokenDependencyIndex,
  type MaterializedToken,
  type TokenId,
} from '../../../src/tokens';

const id = (value: string) => value as TokenId;
const token = (path: string, source: string): MaterializedToken => ({
  id: id(`id-${path}`),
  setId: 'set',
  path,
  name: path,
  type: 'number',
  value: { type: 'number', source },
});

describe('TokenDependencyIndex invariants', () => {
  it('returns a finite unique closure containing every reachable dependent', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            from: fc.integer({ min: 0, max: 8 }),
            to: fc.integer({ min: 0, max: 8 }),
          }),
          { maxLength: 40 },
        ),
        fc.integer({ min: 0, max: 8 }),
        (edges, root) => {
          const referencesByTarget = new Map<number, Set<number>>();
          for (const edge of edges) {
            const refs = referencesByTarget.get(edge.to) ?? new Set<number>();
            refs.add(edge.from);
            referencesByTarget.set(edge.to, refs);
          }
          const index = new TokenDependencyIndex();
          index.rebuild(
            [...referencesByTarget].map(([target, refs]) =>
              token(
                `v${target}`,
                [...refs].map((ref) => `{v${ref}}`).join(' + ') || '0',
              ),
            ),
          );
          const actual = index.getAffectedPaths([`v${root}`]);
          expect(new Set(actual).size).toBe(actual.length);
          expect(actual.length).toBeLessThanOrEqual(9);
          for (const path of actual) {
            const target = Number(path.slice(1));
            for (const [dependent, refs] of referencesByTarget) {
              if (refs.has(target)) expect(actual).toContain(`v${dependent}`);
            }
          }
        },
      ),
      { numRuns: 150 },
    );
  });
});
