import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import { createNode, type TransformComponent } from '@repo/engine/nodes';
import {
  concatAffine,
  mapAffinePoint,
  transformAffine,
} from '@repo/engine/geometry';
import {
  applyAutoFitProjection,
  projectAutoFitContainer,
} from '../../../../src/rendering/helpers/autoFit';

const pose = fc.record({
  x: fc.integer({ min: -2000, max: 2000 }),
  y: fc.integer({ min: -2000, max: 2000 }),
  width: fc.integer({ min: 1, max: 1000 }),
  height: fc.integer({ min: 1, max: 1000 }),
  rotation: fc.integer({ min: -180, max: 180 }),
  skew: fc.integer({ min: -30, max: 30 }),
  flipHorizontal: fc.boolean(),
});

describe('auto-fit geometry invariants', () => {
  it.prop([pose, fc.array(pose, { minLength: 1, maxLength: 5 })], {
    numRuns: 200,
  })(
    'preserves every child-local point under rotated, skewed and mirrored wrappers',
    (parentPose, childPoses) => {
      const parent = createNode('frame', {
        transform: parentPose,
        componentSet: { defaultVariantId: '', variantAxes: [] },
      });
      const children = childPoses.map((transform) =>
        createNode('frame', {
          transform,
          componentVariant: { coordinates: {} },
        }),
      );
      const projection = projectAutoFitContainer(parent, children);
      expect(projection).not.toBeNull();
      const writes = new Map<string, TransformComponent>();
      applyAutoFitProjection(
        parent,
        children,
        projection!,
        (node, transform) => {
          writes.set(node.id, transform);
        },
      );
      const fittedParent = writes.get(parent.id) ?? parentPose;
      children.forEach((child) => {
        const transform = child.components.transform;
        const before = concatAffine(
          transformAffine(parentPose),
          transformAffine(transform),
        );
        const after = concatAffine(
          transformAffine(fittedParent),
          transformAffine(writes.get(child.id) ?? transform),
        );
        // Original local coordinates are intentional: descendants live in
        // this coordinate space, so matching only an AABB is insufficient.
        for (const point of [
          { x: 0, y: 0 },
          { x: transform.width, y: 0 },
          { x: transform.width, y: transform.height },
          { x: 0, y: transform.height },
          { x: transform.width / 3, y: transform.height / 4 },
        ]) {
          const expected = mapAffinePoint(before, point);
          const actual = mapAffinePoint(after, point);
          expect(actual.x).toBeCloseTo(expected.x, 7);
          expect(actual.y).toBeCloseTo(expected.y, 7);
        }
      });
    },
  );
});
