/**
 * Invariant: the key set of `getRecentTouchedComponents()` is always a SUBSET
 * of `getRecentChangedNodeIds()` after the same batch of random component
 * edits — every node with precise touched keys must also be reported as
 * changed (touched ids ⊆ changed ids). Structural ops are exempt from
 * touched-population, so the relationship can never invert.
 */
// NOTE: vanilla `fc.assert(fc.property(...))` rather than `@fast-check/vitest`'s
// `test.prop` — the installed `@fast-check/vitest` declares vitest ^4.1.0 as a
// peer dep and imports internals absent from the 3.x line this workspace pins.
// Vanilla fast-check gives identical property semantics (shrinking + seeded
// repro) without the version clash; matches the sibling
// `scene-graph.invariants.test.ts`.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';

type Edit =
  | { kind: 'transform' }
  | { kind: 'appearance' }
  | { kind: 'fills' }
  | { kind: 'add' }
  | { kind: 'remove' };

const arbEdit: fc.Arbitrary<Edit> = fc.oneof(
  fc.constant<Edit>({ kind: 'transform' }),
  fc.constant<Edit>({ kind: 'appearance' }),
  fc.constant<Edit>({ kind: 'fills' }),
  fc.constant<Edit>({ kind: 'add' }),
  fc.constant<Edit>({ kind: 'remove' }),
);

describe('getRecentTouchedComponents invariants', () => {
  it('I-T1: touched ids ⊆ changed ids after any batch of random edits', () => {
    fc.assert(
      fc.property(fc.array(arbEdit, { minLength: 1, maxLength: 30 }), (edits) => {
        const graph = createStandaloneSceneGraph();
        const seed = createNode('rect');
        graph.addNode(seed);
        const live: string[] = [seed.id];

        // Drain the initial add so the assertion only sees the random batch.
        graph.getRecentChangedNodeIds();
        graph.getRecentTouchedComponents();

        let counter = 0;
        for (const edit of edits) {
          switch (edit.kind) {
            case 'transform':
              graph.updateComponent(seed.id, 'transform', { x: ++counter });
              break;
            case 'appearance':
              graph.updateComponent(seed.id, 'appearance', { opacity: (counter++ % 10) / 10 });
              break;
            case 'fills':
              graph.updateCollectionItem(seed.id, 'fills', 0, { opacity: (counter++ % 10) / 10 });
              break;
            case 'add': {
              const n = createNode('rect');
              graph.addNode(n);
              live.push(n.id);
              break;
            }
            case 'remove': {
              if (live.length > 1) {
                const victim = live.pop()!;
                graph.removeNode(victim);
              }
              break;
            }
          }
        }

        const changed = new Set(graph.getRecentChangedNodeIds());
        const touched = graph.getRecentTouchedComponents();

        // Subset relation: every id with touched keys is also a changed id.
        for (const id of touched.keys()) {
          expect(changed.has(id)).toBe(true);
        }
      }),
    );
  });
});
