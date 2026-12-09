import { describe, it, expect } from 'vitest';
import {
  rectToSubPath,
  ellipseToSubPath,
  lineToSubPath,
} from '../../src/paths/conversion';

describe('rectToSubPath', () => {
  it('converts a basic rect to 4-vertex closed subpath', () => {
    const result = rectToSubPath({ x: 0, y: 0, width: 100, height: 50 });
    expect(result.vertices.length).toBe(4);
    expect(result.closed).toBe(true);
    expect(result.vertices[0]!).toMatchObject({ x: 0, y: 0 });
    expect(result.vertices[1]!).toMatchObject({ x: 100, y: 0 });
    expect(result.vertices[2]!).toMatchObject({ x: 100, y: 50 });
    expect(result.vertices[3]!).toMatchObject({ x: 0, y: 50 });
  });

  it('all vertices are straight without corner radius', () => {
    const result = rectToSubPath({ x: 0, y: 0, width: 100, height: 100 });
    for (const v of result.vertices) {
      expect(v.vertexType).toBe('straight');
      expect(v.handleIn).toBeNull();
      expect(v.handleOut).toBeNull();
    }
  });

  it('produces CW winding (TL -> TR -> BR -> BL)', () => {
    const result = rectToSubPath({ x: 10, y: 20, width: 50, height: 30 });
    expect(result.vertices[0]).toMatchObject({ x: 10, y: 20 });
    expect(result.vertices[1]).toMatchObject({ x: 60, y: 20 });
    expect(result.vertices[2]).toMatchObject({ x: 60, y: 50 });
    expect(result.vertices[3]).toMatchObject({ x: 10, y: 50 });
  });
});

describe('ellipseToSubPath', () => {
  it('converts an ellipse to 4-vertex closed subpath with handles', () => {
    const result = ellipseToSubPath({ x: 0, y: 0, width: 100, height: 100 });
    expect(result.vertices.length).toBe(4);
    expect(result.closed).toBe(true);
    for (const v of result.vertices) {
      expect(v.vertexType).toBe('mirrored');
      expect(v.handleIn).not.toBeNull();
      expect(v.handleOut).not.toBeNull();
    }
  });
});

describe('lineToSubPath', () => {
  it('converts line points to open subpath', () => {
    const result = lineToSubPath([
      [0, 0],
      [100, 50],
    ]);
    expect(result.vertices.length).toBe(2);
    expect(result.closed).toBe(false);
    expect(result.vertices[0]).toMatchObject({ x: 0, y: 0 });
    expect(result.vertices[1]).toMatchObject({ x: 100, y: 50 });
  });
});
