import { fc, it } from '@fast-check/vitest';
import {
  createStandaloneSceneGraph,
  createTestNode as createNode,
} from '@repo/engine/testing';
import { expect } from 'vitest';
import {
  GeometryProjectionCache,
  projectSceneGeometry,
  type GeometryInvalidationFact,
  type GeometryProjectionEnvironment,
  type GeometryStage,
} from '../../../src/geometry-projection';
import type { UnwrappedRun } from '../../../src/shapes/text/wrap';

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function environment(stage: GeometryStage): GeometryProjectionEnvironment {
  return {
    createMeasureContext: () => ({
      font: '',
      measureText: (text: string) => ({ width: text.length }),
    }),
    resolveFontCoverageFallback: (runs: readonly UnwrappedRun[]) => [...runs],
    segmentGraphemes: (text: string) => [...text].map((_, index) => index),
    resolveAutoLayoutBaseline: () => undefined,
    compareCodeUnits,
    createStages: () => [stage],
  };
}

function rotate<T>(values: readonly T[], offset: number): T[] {
  if (values.length === 0) return [];
  const pivot = offset % values.length;
  return [...values.slice(pivot), ...values.slice(0, pivot)];
}

it.prop(
  [
    fc.uniqueArray(fc.stringMatching(/^[a-z]{1,5}$/), {
      minLength: 1,
      maxLength: 8,
    }),
    fc.array(fc.nat(), { minLength: 1, maxLength: 16 }),
  ],
  { numRuns: 100, seed: 252_001 },
)(
  '[AL-E2E-SAFE-003][AL-PROPERTY-013][AL-PROPERTY-014] equivalent invalidation permutations and duplicates are local and return the same finite canonical plan',
  (ids, hints) => {
    const graph = createStandaloneSceneGraph();
    for (const id of ids) {
      const node = createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10 },
      });
      node.id = id;
      graph.addNode(node);
    }
    const outside = createNode('rect', {
      transform: { x: 91, y: 73, width: 19, height: 17 },
    });
    outside.id = '__outside_dependency_closure__';
    graph.addNode(outside);
    const outsideBefore = JSON.stringify(graph.getNode(outside.id));
    const stage: GeometryStage = {
      name: 'canonical-width',
      project({ baseRead, affectedIds }) {
        return new Map(
          [...affectedIds].map((id) => {
            const transform = baseRead.getNode(id)!.components.transform;
            return [id, { transform: { ...transform, width: 20 } }] as const;
          }),
        );
      },
    };
    const facts: GeometryInvalidationFact[] = ids.map((nodeId) => ({
      nodeId,
      quantity: 'final-transform',
      reason: 'node-change',
    }));
    const permuted = rotate([...facts].reverse(), hints[0] ?? 0);
    const duplicated = rotate([...permuted, ...permuted], hints[1] ?? 0);
    const request = {
      environment: environment(stage),
      allowedNodeIds: ids,
      maxPasses: 4,
    } as const;

    const first = projectSceneGeometry(graph, {
      ...request,
      invalidations: facts,
    });
    const second = projectSceneGeometry(graph, {
      ...request,
      invalidations: duplicated,
    });

    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    for (const patch of first.patches) {
      expect(
        Object.values(patch.transform).every(
          (value) => typeof value === 'boolean' || Number.isFinite(value),
        ),
      ).toBe(true);
      expect(Object.is(patch.transform.x, -0)).toBe(false);
      expect(Object.is(patch.transform.y, -0)).toBe(false);
    }
    for (const id of ids) {
      expect(graph.getNode(id)?.components.transform.width).toBe(10);
    }
    expect(JSON.stringify(graph.getNode(outside.id))).toBe(outsideBefore);

    const cyclicEnvironment = environment({
      name: 'period-two',
      project({ read, affectedIds }) {
        return new Map(
          [...affectedIds].map((id) => {
            const transform = read.getNode(id)!.components.transform;
            return [
              id,
              {
                transform: {
                  ...transform,
                  width: transform.width === 10 ? 20 : 10,
                },
              },
            ] as const;
          }),
        );
      },
    });
    const firstCycle = projectSceneGeometry(graph, {
      ...request,
      environment: cyclicEnvironment,
      invalidations: facts,
    });
    const duplicateCycle = projectSceneGeometry(graph, {
      ...request,
      environment: cyclicEnvironment,
      invalidations: duplicated,
    });
    expect(firstCycle.diagnostics[0]?.kind).toBe('cycle');
    expect(JSON.stringify(duplicateCycle)).toBe(JSON.stringify(firstCycle));
  },
);

it.prop(
  [fc.array(fc.nat({ max: 32 }), { maxLength: 32 }), fc.nat({ max: 32 })],
  { numRuns: 100, seed: 252_002 },
)(
  '[AL-PROPERTY-015] cold, warm, and arbitrarily evicted caches return the same canonical result',
  (evictions, generation) => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10 },
    });
    root.id = 'root';
    graph.addNode(root);
    const stage: GeometryStage = {
      name: 'settled-width',
      project({ baseRead }) {
        const transform = baseRead.getNode(root.id)!.components.transform;
        return new Map([[root.id, { transform: { ...transform, width: 20 } }]]);
      },
    };
    const projectionEnvironment = environment(stage);
    const cache = new GeometryProjectionCache(32);
    const request = {
      environment: projectionEnvironment,
      allowedNodeIds: [root.id],
      maxPasses: 4,
      cache,
      cacheKey: `revision:${generation}`,
    } as const;

    const cold = projectSceneGeometry(graph, {
      ...request,
      cache: undefined,
      cacheKey: undefined,
    });
    const warm = projectSceneGeometry(graph, request);
    const warmAgain = projectSceneGeometry(graph, request);
    for (const eviction of evictions)
      cache.evict(
        eviction % 2 === 0 ? request.cacheKey : `missing:${eviction}`,
      );
    const afterEviction = projectSceneGeometry(graph, request);

    expect(warm).toEqual(cold);
    expect(warmAgain).toEqual(cold);
    expect(afterEviction).toEqual(cold);
  },
);
