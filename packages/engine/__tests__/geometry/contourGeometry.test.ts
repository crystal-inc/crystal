import { describe, expect, it } from 'vitest';
import { contourVerticesFromAffine } from '../../src/geometry/contourGeometry';
import { transformAffine } from '../../src/geometry/affine';
import type { SubPath } from '../../src/nodes/types';

const straight = (x: number, y: number): SubPath['vertices'][number] => ({
  x,
  y,
  handleIn: null,
  handleOut: null,
  vertexType: 'straight',
});

describe('contourVerticesFromAffine', () => {
  it('resolves handles to ABSOLUTE endpoints, mapped by the same affine', () => {
    const subPath: SubPath = {
      closed: true,
      vertices: [
        {
          x: 10,
          y: 0,
          handleIn: { x: -4, y: 0 },
          handleOut: { x: 4, y: 3 },
          vertexType: 'mirrored',
        },
        straight(20, 0),
      ],
    };
    // A pure translation, so the arithmetic is readable: the affine adds
    // (100, 50) to every point it touches.
    const affine = transformAffine({
      x: 100,
      y: 50,
      width: 20,
      height: 10,
      rotation: 0,
      skew: 0,
    });

    const [first, second] = contourVerticesFromAffine([subPath], affine);
    expect(first).toEqual({
      anchor: { x: 110, y: 50 },
      // The handle is stored as an OFFSET from its anchor and comes out as the
      // point it actually reaches.
      handleIn: { x: 106, y: 50 },
      handleOut: { x: 114, y: 53 },
      startsSubPath: true,
    });
    expect(second).toEqual({
      anchor: { x: 120, y: 50 },
      handleIn: null,
      handleOut: null,
      startsSubPath: false,
    });
  });

  it('marks the first vertex of every ring and no other', () => {
    const ring = (offset: number): SubPath => ({
      closed: true,
      vertices: [
        straight(offset, 0),
        straight(offset + 5, 0),
        straight(offset + 5, 5),
      ],
    });

    const vertices = contourVerticesFromAffine(
      [ring(0), ring(20)],
      transformAffine({
        x: 0,
        y: 0,
        width: 30,
        height: 10,
        rotation: 0,
        skew: 0,
      }),
    );
    expect(vertices.map((v) => v.startsSubPath)).toEqual([
      true,
      false,
      false,
      true,
      false,
      false,
    ]);
  });

  it('turns a handle by the rotation its anchor is turned by', () => {
    const subPath: SubPath = {
      closed: false,
      vertices: [
        {
          x: 0,
          y: 0,
          handleIn: null,
          handleOut: { x: 10, y: 0 },
          vertexType: 'asymmetric',
        },
      ],
    };
    // A quarter turn about the box centre: the handle that pointed along +x
    // must come out pointing along +y relative to its own anchor.
    const affine = transformAffine({
      x: 0,
      y: 0,
      width: 20,
      height: 20,
      rotation: 90,
      skew: 0,
    });

    const [vertex] = contourVerticesFromAffine([subPath], affine);
    const dx = vertex!.handleOut!.x - vertex!.anchor.x;
    const dy = vertex!.handleOut!.y - vertex!.anchor.y;
    expect(dx).toBeCloseTo(0, 9);
    expect(dy).toBeCloseTo(10, 9);
  });
});
