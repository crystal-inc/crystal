import { describe, it, expect } from 'vitest';
import { subPathsToPathD, roundedRectPathD } from '../../src/svg-export/emitPath';
import { rectToSubPath, ellipseToSubPath } from '../../src/paths/conversion';
import type { SubPath } from '../../src/nodes/types';

describe('subPathsToPathD', () => {
  it('emits M/L/Z for a closed straight-edged rect subpath', () => {
    const d = subPathsToPathD([rectToSubPath({ x: 0, y: 0, width: 100, height: 50 })]);
    expect(d).toBe('M 0 0 L 100 0 L 100 50 L 0 50 Z');
  });

  it('emits a C segment when vertices carry bezier handles (ellipse)', () => {
    const d = subPathsToPathD([ellipseToSubPath({ x: 0, y: 0, width: 40, height: 40 })]);
    expect(d).toContain('C ');
    expect(d).toMatch(/Z$/);
  });

  it('emits a cubic between two explicitly-handled vertices', () => {
    const sub: SubPath = {
      closed: false,
      vertices: [
        { x: 0, y: 0, handleIn: null, handleOut: { x: 10, y: 0 }, vertexType: 'asymmetric' },
        { x: 100, y: 0, handleIn: { x: -10, y: 0 }, handleOut: null, vertexType: 'asymmetric' },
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

  it('clamps a radius to half the smaller dimension', () => {
    const d = roundedRectPathD(20, 10, {
      topLeft: 100,
      topRight: 100,
      bottomRight: 100,
      bottomLeft: 100,
    });
    // half of min(20,10) === 5
    expect(d).toContain('A 5 5');
  });
});
