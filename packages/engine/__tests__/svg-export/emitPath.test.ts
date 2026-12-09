import { describe, it, expect } from 'vitest';
import {
  subPathsToPathD,
  roundedRectPathD,
} from '../../src/svg-export/emitPath';
import { contourCornerRadii } from '../../src/geometry/cornerKernel';
import { rectToSubPath, ellipseToSubPath } from '../../src/paths/conversion';
import type { SubPath } from '../../src/nodes/types';

describe('subPathsToPathD', () => {
  it('emits M/L/Z for a closed straight-edged rect subpath', () => {
    const d = subPathsToPathD([
      rectToSubPath({ x: 0, y: 0, width: 100, height: 50 }),
    ]);
    expect(d).toBe('M 0 0 L 100 0 L 100 50 L 0 50 Z');
  });

  it('emits a C segment when vertices carry bezier handles (ellipse)', () => {
    const d = subPathsToPathD([
      ellipseToSubPath({ x: 0, y: 0, width: 40, height: 40 }),
    ]);
    expect(d).toContain('C ');
    expect(d).toMatch(/Z$/);
  });

  it('emits a cubic between two explicitly-handled vertices', () => {
    const sub: SubPath = {
      closed: false,
      vertices: [
        {
          x: 0,
          y: 0,
          handleIn: null,
          handleOut: { x: 10, y: 0 },
          vertexType: 'asymmetric',
        },
        {
          x: 100,
          y: 0,
          handleIn: { x: -10, y: 0 },
          handleOut: null,
          vertexType: 'asymmetric',
        },
      ],
    };
    expect(subPathsToPathD([sub])).toBe('M 0 0 C 10 0 90 0 100 0');
  });

  it('skips an empty subpath', () => {
    expect(subPathsToPathD([{ closed: true, vertices: [] }])).toBe('');
  });
});

describe('roundedRectPathD', () => {
  it('emits arc corners for non-uniform per-corner radii', () => {
    const d = roundedRectPathD(100, 100, {
      topLeft: 10,
      topRight: 0,
      bottomRight: 5,
      bottomLeft: 0,
    });
    expect(d).toContain('A 10 10');
    expect(d).toContain('A 5 5');
    expect(d).toMatch(/Z$/);
  });

  it('reduces four equally greedy corners to their even share of the short edge', () => {
    const d = roundedRectPathD(20, 10, {
      topLeft: 100,
      topRight: 100,
      bottomRight: 100,
      bottomLeft: 100,
    });
    // All four ask the same, so every edge halves: 5 on the 10-tall edges,
    // which is the smaller of each corner's two shares. (The answer coincides
    // with the retired "half the smaller dimension" clamp because the demands
    // are equal — it is the sharing rule that produces it, see below.)
    expect(d).toContain('A 5 5');
  });

  it('lets a corner whose neighbour asks nothing take the whole edge', () => {
    // The uneven-corner reproduction, exported: 100 × 300 with a radius of 100 on the
    // top-left corner only. The exported fill has to be the shape the canvas
    // fill draws — and the border drawn around it — rather than a third
    // reading that cuts every corner to half the SHORTER side, 50.
    const d = roundedRectPathD(100, 300, {
      topLeft: 100,
      topRight: 0,
      bottomRight: 0,
      bottomLeft: 0,
    });

    const [effective] = contourCornerRadii(
      [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 300 },
        { x: 0, y: 300 },
      ],
      [100, 0, 0, 0],
    );
    expect(effective).toBe(100);
    expect(d).toContain('A 100 100');
    expect(d).not.toContain('A 50 50');
  });
});
