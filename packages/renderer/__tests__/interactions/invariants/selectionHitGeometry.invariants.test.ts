import { describe, expect } from 'vitest';
import { fc, test } from '@fast-check/vitest';
import { mapAffinePoint, transformAffine } from '@repo/engine/geometry';
import {
  buildSelectionHitGeometry,
  buildSelectionSummaryHitGeometry,
} from '../../../src/interactions/helpers/selectionHitGeometry';
import { ALL_HANDLES_MASK } from '../../../src/rendering/helpers/selectionGeometry';
import { hitTestHandles } from '../../../src/interactions/helpers/chromeHitTest';
import { inputs, makeGraph, makeNode } from '../_selectionHitGeometryFixtures';

describe('selection hit geometry invariants', () => {
  test.prop(
    {
      rotation: fc.integer({ min: -180, max: 180 }),
      skew: fc.integer({ min: -75, max: 75 }),
      scale: fc.constantFrom(0.1, 0.5, 1, 2),
      direction: fc.integer({ min: -180, max: 180 }),
    },
    { numRuns: 1000 },
  )(
    'preserves a 20px central move surface under rotation, shear and zoom in both geometry paths',
    ({ rotation, skew, scale, direction }) => {
      const box = {
        x: 10,
        y: 20,
        width: 100 / scale,
        height: 100 / scale,
        rotation,
        skew,
      };
      const graph = makeGraph({ a: makeNode('a', box) });
      const viewport = { x: 53, y: -17, scale };
      const geometry = buildSelectionHitGeometry({
        ...inputs(graph, new Set(['a'])),
        viewport,
      });
      const summaryGeometry = buildSelectionSummaryHitGeometry(
        {
          box,
          resize: {
            enabled: true,
            visible: true,
            handleMask: ALL_HANDLES_MASK,
          },
          rotation: { enabled: true, visible: true },
        },
        viewport,
      );
      const world = mapAffinePoint(transformAffine(box), {
        x: box.width / 2,
        y: box.height / 2,
      });
      // A point just inside a 20px-diameter circle must still move the selection.
      const angle = (direction * Math.PI) / 180;
      const x = world.x * scale + viewport.x + 9.99 * Math.cos(angle);
      const y = world.y * scale + viewport.y + 9.99 * Math.sin(angle);
      expect(hitTestHandles(x, y, geometry)).toBeNull();
      expect(hitTestHandles(x, y, summaryGeometry)).toBeNull();
    },
  );

  test.prop(
    {
      rotation: fc.integer({ min: -180, max: 180 }),
      skew: fc.integer({ min: -75, max: 75 }),
      scale: fc.constantFrom(0.1, 0.5, 1, 2),
      across: fc.integer({ min: 1, max: 99 }),
      down: fc.integer({ min: 1, max: 99 }),
    },
    { numRuns: 1000 },
  )(
    'reserves the affine selection interior for moving at every orientation',
    ({ rotation, skew, scale, across, down }) => {
      const box = { x: 10, y: 20, width: 100, height: 2, rotation, skew };
      const graph = makeGraph({ a: makeNode('a', box) });
      const viewport = { x: 53, y: -17, scale };
      const geometry = buildSelectionHitGeometry({
        ...inputs(graph, new Set(['a'])),
        viewport,
      });
      const world = mapAffinePoint(transformAffine(box), {
        x: across,
        y: down / 50,
      });
      expect(
        hitTestHandles(
          world.x * scale + viewport.x,
          world.y * scale + viewport.y,
          geometry,
        ),
      ).toBeNull();
    },
  );

  test.prop(
    {
      shortSidePx: fc.integer({ min: 1, max: 20 }),
      longSidePx: fc.integer({ min: 80, max: 200 }),
      scale: fc.constantFrom(0.1, 0.5, 1, 2),
      rotation: fc.integer({ min: -180, max: 180 }),
      skew: fc.integer({ min: -60, max: 60 }),
      vertical: fc.boolean(),
    },
    { numRuns: 1000 },
  )(
    'keeps every exposed resize control reachable at its anchor in both geometry paths',
    ({ shortSidePx, longSidePx, scale, rotation, skew, vertical }) => {
      const box = {
        x: 10,
        y: 20,
        width: (vertical ? shortSidePx : longSidePx) / scale,
        height: (vertical ? longSidePx : shortSidePx) / scale,
        rotation,
        skew,
      };
      const graph = makeGraph({ a: makeNode('a', box) });
      const viewport = { x: 53, y: -17, scale };
      const geometry = buildSelectionHitGeometry({
        ...inputs(graph, new Set(['a'])),
        viewport,
      });
      const summaryGeometry = buildSelectionSummaryHitGeometry(
        {
          box,
          resize: {
            enabled: true,
            visible: true,
            handleMask: ALL_HANDLES_MASK,
          },
          rotation: { enabled: true, visible: true },
        },
        viewport,
      );
      for (const handle of geometry.handles) {
        const expected = {
          type: 'handle',
          position: handle.position,
          scopeIndex: 0,
        };
        expect(
          hitTestHandles(handle.screenX, handle.screenY, geometry),
        ).toEqual(expected);
        expect(
          hitTestHandles(handle.screenX, handle.screenY, summaryGeometry),
        ).toEqual(expected);
      }
    },
  );
});
