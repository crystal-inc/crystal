import { createTestNode as createNode } from '@repo/engine/testing';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import {
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
} from '@repo/engine/serialization';
import fc from 'fast-check';
import { expect, it } from 'vitest';
import {
  projectSceneGeometry,
  type GeometryProjectionEnvironment,
  type GeometryStage,
} from '../../../src/geometry-projection';
import type { UnwrappedRun } from '../../../src/shapes/text/wrap';
import { materializeSceneGeometry } from '../../../src/systems/SceneGeometryProjection';

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

it('property: allowed-id permutations produce the same ordered patch sequence without graph writes', () => {
  fc.assert(
    fc.property(
      fc.uniqueArray(fc.stringMatching(/^[a-z]{1,5}$/), {
        minLength: 1,
        maxLength: 8,
      }),
      fc.array(fc.nat(), { minLength: 1, maxLength: 16 }),
      (ids, hints) => {
        const graph = createStandaloneSceneGraph();
        for (const id of ids) {
          const node = createNode('rect', {
            transform: { x: 0, y: 0, width: 10, height: 10 },
          });
          node.id = id;
          graph.addNode(node);
        }
        const stage: GeometryStage = {
          name: 'canonical-width',
          project({ baseRead }) {
            return new Map(
              ids.map((id) => {
                const transform = baseRead.getNode(id)!.components.transform;
                return [
                  id,
                  { transform: { ...transform, width: 20 } },
                ] as const;
              }),
            );
          },
        };
        const environment: GeometryProjectionEnvironment = {
          createMeasureContext: () => ({
            font: '',
            measureText: (text: string) => ({ width: text.length }),
          }),
          resolveFontCoverageFallback: (runs: readonly UnwrappedRun[]) => [
            ...runs,
          ],
          segmentGraphemes: (text: string) =>
            [...text].map((_, index) => index),
          resolveAutoLayoutBaseline: () => undefined,
          compareCodeUnits,
          createStages: () => [stage],
        };
        const permutation = [...ids].sort((left, right) => {
          const leftHint = hints[ids.indexOf(left)] ?? 0;
          const rightHint = hints[ids.indexOf(right)] ?? 0;
          return leftHint - rightHint || compareCodeUnits(left, right);
        });

        const first = projectSceneGeometry(graph, {
          environment,
          allowedNodeIds: ids,
          maxPasses: 2,
        });
        const second = projectSceneGeometry(graph, {
          environment,
          allowedNodeIds: permutation,
          maxPasses: 2,
        });

        expect(second).toEqual(first);
        expect(first.patches.map((patch) => patch.nodeId)).toEqual(
          [...ids].sort(compareCodeUnits),
        );
        for (const id of ids) {
          expect(graph.getNode(id)?.components.transform.width).toBe(10);
        }
      },
    ),
    { numRuns: 100 },
  );
});

it('property: settled current Flex geometry stays settled after save and reload', () => {
  const layoutArb = fc
    .record({
      direction: fc.constantFrom('horizontal' as const, 'vertical' as const),
      horizontalSizing: fc.constantFrom('fixed' as const, 'hug' as const),
      verticalSizing: fc.constantFrom('fixed' as const, 'hug' as const),
      distribution: fc.constantFrom(
        'packed' as const,
        'between' as const,
        'around' as const,
        'evenly' as const,
      ),
      itemGap: fc.integer({ min: -20, max: 40 }),
      counterGap: fc.option(fc.integer({ min: 0, max: 40 }), {
        nil: undefined,
      }),
      stacking: fc.constantFrom(
        'last-on-top' as const,
        'first-on-top' as const,
      ),
      frameWidth: fc.integer({ min: 20, max: 400 }),
      frameHeight: fc.integer({ min: 20, max: 400 }),
      children: fc.array(
        fc.record({
          width: fc.integer({ min: 1, max: 100 }),
          height: fc.integer({ min: 1, max: 100 }),
          minWidth: fc.integer({ min: 0, max: 50 }),
          maxWidthDelta: fc.integer({ min: 0, max: 100 }),
          minHeight: fc.integer({ min: 0, max: 50 }),
          maxHeightDelta: fc.integer({ min: 0, max: 100 }),
        }),
        { maxLength: 4 },
      ),
    })
    .map((value) => {
      if (value.children.length === 0 || value.distribution === 'packed') {
        return value;
      }
      return value.direction === 'horizontal'
        ? { ...value, horizontalSizing: 'fixed' as const }
        : { ...value, verticalSizing: 'fixed' as const };
    });
  fc.assert(
    fc.property(layoutArb, (value) => {
      const graph = createStandaloneSceneGraph();
      const frame = createNode('frame', {
        transform: {
          x: 5,
          y: 7,
          width: value.frameWidth,
          height: value.frameHeight,
          rotation: 0,
        },
        children: {
          clipContent: false,
          flexLayout: {
            mode: 'flex',
            direction: value.direction,
            sizing: {
              horizontal: value.horizontalSizing,
              vertical: value.verticalSizing,
            },
            alignment: { horizontal: 'start', vertical: 'start' },
            distribution: { mode: value.distribution, gap: value.itemGap },
            wrap: value.direction === 'horizontal',
            counterAxis: {
              mode: 'auto',
              ...(value.counterGap === undefined
                ? {}
                : { gap: value.counterGap }),
            },
            stacking: value.stacking,
            padding: { top: 3, right: 5, bottom: 7, left: 11 },
            strokesIncludedInLayout: true,
          },
        },
      });
      frame.id = 'frame';
      graph.addNode(frame);
      for (const [index, childValue] of value.children.entries()) {
        const child = createNode('rect', {
          transform: {
            x: index * 20,
            y: index * 15,
            width: childValue.width,
            height: childValue.height,
            rotation: 0,
          },
          layoutChild: {
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
            participation: 'flow',
            bounds: {
              horizontal: {
                min: childValue.minWidth,
                max: childValue.minWidth + childValue.maxWidthDelta,
              },
              vertical: {
                min: childValue.minHeight,
                max: childValue.minHeight + childValue.maxHeightDelta,
              },
            },
          },
        });
        child.id = `child-${index}`;
        graph.addNode(child, frame.id);
      }
      const allowedNodeIds = [
        frame.id,
        ...value.children.map((_, index) => `child-${index}`),
      ];
      const settled = materializeSceneGeometry(graph, allowedNodeIds);
      expect(settled.diagnostics).toEqual([]);
      const saved = encodeNativeSceneSnapshot(graph, [frame.id]);
      const reloaded = decodeNativeSceneSnapshot(saved);
      const afterReload = materializeSceneGeometry(reloaded, allowedNodeIds);

      expect(afterReload.diagnostics).toEqual([]);
      expect(afterReload.patches.size).toBe(0);
      expect(encodeNativeSceneSnapshot(reloaded, [frame.id])).toEqual(saved);
    }),
    { numRuns: 100, seed: 253_001 },
  );
});
