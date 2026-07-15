import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  VariableDependencyIndex,
  type MaterializedVariable,
  type VariableId,
} from '../../src/variables';

const id = (value: string) => value as VariableId;
const variable = (path: string, source: string): MaterializedVariable => ({
  id: id(`id-${path}`),
  setId: 'set',
  path,
  name: path,
  type: 'number',
  value: { type: 'number', source },
});

describe('VariableDependencyIndex', () => {
  it('returns cycle-safe reverse transitive closure in deterministic breadth-first order', () => {
    const index = new VariableDependencyIndex();
    index.rebuild([
      variable('primitive', '4'),
      variable('semantic', '{primitive} * 2'),
      variable('component', '{semantic} + 1'),
      variable('cycle-a', '{cycle-b}'),
      variable('cycle-b', '{cycle-a} + {primitive}'),
    ]);

    expect(index.getAffectedPaths(['primitive'])).toEqual([
      'primitive',
      'cycle-b',
      'semantic',
      'cycle-a',
      'component',
    ]);
  });

  it('deduplicates repeated references and changed roots', () => {
    const index = new VariableDependencyIndex();
    index.rebuild([variable('semantic', '{primitive} + {primitive}')]);
    expect(index.getAffectedPaths(['primitive', 'primitive'])).toEqual([
      'primitive',
      'semantic',
    ]);
  });

  it('property: closure is finite, unique, and contains every reachable dependent', () => {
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
          const index = new VariableDependencyIndex();
          index.rebuild(
            [...referencesByTarget].map(([target, refs]) =>
              variable(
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
