import { describe, expect } from 'vitest';
import { it } from '@fast-check/vitest';
import { prepareDuplicateForest } from '../../../src/operations/duplicateNodes';
import {
  arbDuplicateForestScene,
  assertDuplicateReferencesResolve,
  assertHierarchyInvariants,
  buildDuplicateForestScene,
  referenceSnapshot,
} from './_duplicateForestArbitraries';

describe('prepareDuplicateForest invariants', () => {
  it.prop([arbDuplicateForestScene()], { numRuns: 200 })(
    'a prepared forest preserves hierarchy and reference closure',
    (plan) => {
      const { graph, sourceIds } = buildDuplicateForestScene(plan);
      const sourceNodeIds = new Set(graph.getAllNodes().keys());
      const before = referenceSnapshot(graph, sourceNodeIds);

      const result = prepareDuplicateForest(graph, sourceIds);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.prepared.materialize(graph, new Map()).ok).toBe(true);

      assertHierarchyInvariants(graph);
      assertDuplicateReferencesResolve(graph, result.prepared.roots);

      const resultIds = result.prepared.roots.map((root) => root.resultId);
      expect(new Set(resultIds).size).toBe(resultIds.length);
      // A result root is a NEW node, never one of the sources it was made from.
      for (const resultId of resultIds) {
        expect(sourceNodeIds.has(resultId)).toBe(false);
      }
      // Preparing and materializing reads the sources and writes only copies.
      expect(referenceSnapshot(graph, sourceNodeIds)).toBe(before);
    },
  );

  it.prop([arbDuplicateForestScene()], { numRuns: 100 })(
    'preparing a forest twice yields two independent copies of the same scene',
    (plan) => {
      const { graph, sourceIds } = buildDuplicateForestScene(plan);
      const first = prepareDuplicateForest(graph, sourceIds);
      const second = prepareDuplicateForest(graph, sourceIds);
      expect(first.ok && second.ok).toBe(true);
      if (!first.ok || !second.ok) return;

      expect(first.prepared.materialize(graph, new Map()).ok).toBe(true);
      expect(second.prepared.materialize(graph, new Map()).ok).toBe(true);

      assertHierarchyInvariants(graph);
      assertDuplicateReferencesResolve(graph, first.prepared.roots);
      assertDuplicateReferencesResolve(graph, second.prepared.roots);

      const firstIds = first.prepared.roots.map((root) => root.resultId);
      const secondIds = second.prepared.roots.map((root) => root.resultId);
      expect(firstIds.some((id) => secondIds.includes(id))).toBe(false);
    },
  );
});
