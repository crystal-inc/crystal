import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { resizeNodeGeometry } from '@repo/engine/geometry';
import { curvedPath } from '../_resizePathFixture';

describe('baked geometry resize invariants', () => {
  it('a positive resize followed by its inverse restores anchors and relative handles', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 10000 }),
        fc.integer({ min: 1, max: 10000 }),
        (width, height) => {
          const node = curvedPath();
          const resized = resizeNodeGeometry(node, { width, height });
          const next = {
            ...node,
            components: {
              ...node.components,
              ...resized,
              transform: { ...node.components.transform, width, height },
            },
          };
          const restored =
            resizeNodeGeometry(next, { width: 100, height: 80 })?.path ??
            next.components.path;
          expect(restored?.fillRule).toBe('evenodd');
          for (const [
            index,
            subPath,
          ] of node.components.path!.subPaths.entries()) {
            expect(restored?.subPaths[index]?.closed).toBe(subPath.closed);
            subPath.vertices.forEach((original, vertexIndex) => {
              const actual = restored?.subPaths[index]?.vertices[vertexIndex];
              expect(actual?.x).toBeCloseTo(original.x, 9);
              expect(actual?.y).toBeCloseTo(original.y, 9);
              for (const handle of ['handleIn', 'handleOut'] as const) {
                if (original[handle] === null)
                  expect(actual?.[handle]).toBeNull();
                else {
                  expect(actual?.[handle]?.x).toBeCloseTo(
                    original[handle].x,
                    9,
                  );
                  expect(actual?.[handle]?.y).toBeCloseTo(
                    original[handle].y,
                    9,
                  );
                }
              }
            });
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});
