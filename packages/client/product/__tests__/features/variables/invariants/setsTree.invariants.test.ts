/**
 * Ordering and slash-tree invariants for the Token Sets list.
 *
 * `buildSetsTree` is what turns the canonical cascade order plus `/`-separated
 * Set names into the rows both Tokens surfaces render, so these pin the two
 * things a reader depends on: the leaf order IS the order it was given, and a
 * leaf sits exactly where its own name puts it.
 */
import { describe, expect } from 'vitest';
import { it } from '@fast-check/vitest';
import { buildSetsTree } from '@/features/variables/shared/setsTree';
import { setNamesArb } from './_setsTreeArbitraries';

describe('Token Set cascade projection', () => {
  it.prop([setNamesArb()])(
    'renders Set leaves in the canonical cascade order it was given',
    (names) => {
      const sets = names.map((name, index) => ({ id: `set-${index}`, name }));

      const leaves = buildSetsTree(sets).flatMap((node) =>
        node.kind === 'leaf' ? [node.setId] : [],
      );

      expect(leaves).toEqual(sets.map((set) => set.id));
    },
  );

  it.prop([setNamesArb()])(
    'keeps the slash tree: every leaf sits under its own name path',
    (names) => {
      const sets = names.map((name, index) => ({ id: `set-${index}`, name }));

      const tree = buildSetsTree(sets);
      for (const node of tree) {
        if (node.kind !== 'leaf') continue;
        const set = sets.find((candidate) => candidate.id === node.setId);
        if (!set) throw new Error(`Missing set for leaf ${node.setId}`);
        const segments = set.name.split('/').filter((s) => s.length > 0);
        expect(node.label).toBe(segments[segments.length - 1] ?? set.name);
        expect(node.parentPath).toBe(segments.slice(0, -1).join('/'));
        expect(node.level).toBe(Math.max(0, segments.length - 1));
      }
    },
  );
});
