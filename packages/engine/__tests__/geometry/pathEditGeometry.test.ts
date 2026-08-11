import { describe, it, expect } from 'vitest';
import {
  pathEditVerticesFromAffine,
  pathEditVerticesWorld,
} from '../../src/geometry/pathEditGeometry';
import { mapAffinePoint, transformAffine } from '../../src/geometry/affine';
import type { PathComponent } from '../../src/nodes';

/** A single-subpath path with the given vertices. */
function path(
  vertices: {
    x: number;
    y: number;
    handleIn?: { x: number; y: number };
    handleOut?: { x: number; y: number };
  }[],
): PathComponent {
  return {
    fillRule: 'nonzero',
    subPaths: [
      {
        closed: false,
        vertices: vertices.map((v) => ({
          x: v.x,
          y: v.y,
          handleIn: v.handleIn ?? null,
          handleOut: v.handleOut ?? null,
          vertexType: 'straight',
        })),
      },
    ],
  };
}

describe('pathEditVerticesWorld', () => {
  it('offsets local vertices by the world origin (no rotation)', () => {
    const result = pathEditVerticesWorld(
      path([
        { x: 10, y: 20 },
        { x: 30, y: 40 },
      ]),
      {
        originX: 100,
        originY: 200,
        rotationDeg: 0,
        width: 50,
        height: 50,
      },
    );
    expect(result).toHaveLength(2);
    expect(result[0]!.anchor).toEqual({ x: 110, y: 220 });
    expect(result[1]!.anchor).toEqual({ x: 130, y: 240 });
    expect(result[0]!.handleIn).toBeNull();
    expect(result[0]!.handleOut).toBeNull();
  });

  it('resolves handle OFFSETS to ABSOLUTE world endpoints', () => {
    const result = pathEditVerticesWorld(
      path([
        { x: 10, y: 10, handleIn: { x: -5, y: 0 }, handleOut: { x: 5, y: 2 } },
      ]),
      { originX: 0, originY: 0, rotationDeg: 0, width: 20, height: 20 },
    );
    // anchor (10,10); in = (10-5, 10+0); out = (10+5, 10+2).
    expect(result[0]!.anchor).toEqual({ x: 10, y: 10 });
    expect(result[0]!.handleIn).toEqual({ x: 5, y: 10 });
    expect(result[0]!.handleOut).toEqual({ x: 15, y: 12 });
  });

  it('rotates each world point about the node center (the bug fix)', () => {
    // A 90° rotation about the box center maps the local origin corner around.
    // Box origin (0,0), size 100×100 → center (50,50). Local (0,0) → world (0,0)
    // → rotate 90° about (50,50): (50 + (0-50)*cos90 - (0-50)*sin90, ...) = (100,0).
    const result = pathEditVerticesWorld(path([{ x: 0, y: 0 }]), {
      originX: 0,
      originY: 0,
      rotationDeg: 90,
      width: 100,
      height: 100,
    });
    expect(result[0]!.anchor.x).toBeCloseTo(100, 5);
    expect(result[0]!.anchor.y).toBeCloseTo(0, 5);
  });

  it('flattens vertices across all subpaths', () => {
    const multi: PathComponent = {
      fillRule: 'nonzero',
      subPaths: [
        {
          closed: false,
          vertices: [
            {
              x: 1,
              y: 1,
              handleIn: null,
              handleOut: null,
              vertexType: 'straight',
            },
          ],
        },
        {
          closed: true,
          vertices: [
            {
              x: 2,
              y: 2,
              handleIn: null,
              handleOut: null,
              vertexType: 'straight',
            },
          ],
        },
      ],
    };
    const result = pathEditVerticesWorld(multi, {
      originX: 0,
      originY: 0,
      rotationDeg: 0,
      width: 10,
      height: 10,
    });
    expect(result).toHaveLength(2);
    expect(result[0]!.anchor).toEqual({ x: 1, y: 1 });
    expect(result[1]!.anchor).toEqual({ x: 2, y: 2 });
  });
});

describe('pathEditVerticesFromAffine', () => {
  it('maps anchors and absolute handle endpoints through skew and mirroring', () => {
    const localToWorld = transformAffine({
      x: 100,
      y: 200,
      width: 120,
      height: 80,
      rotation: 23,
      skew: -31,
      flipHorizontal: true,
    });

    const result = pathEditVerticesFromAffine(
      path([
        {
          x: 18,
          y: 27,
          handleIn: { x: -7, y: 5 },
          handleOut: { x: 11, y: -9 },
        },
      ]),
      localToWorld,
    );

    expect(result[0]!.anchor).toEqual(
      mapAffinePoint(localToWorld, { x: 18, y: 27 }),
    );
    expect(result[0]!.handleIn).toEqual(
      mapAffinePoint(localToWorld, { x: 11, y: 32 }),
    );
    expect(result[0]!.handleOut).toEqual(
      mapAffinePoint(localToWorld, { x: 29, y: 18 }),
    );
  });
});
