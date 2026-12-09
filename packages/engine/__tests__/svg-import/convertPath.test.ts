import { describe, it, expect } from 'vitest';
import { convertPathD } from '../../src/svg-import/convertPath';

describe('convertPathD', () => {
  it('parses M/L into straight vertices', () => {
    const result = convertPathD('M 0 0 L 10 0 L 10 10 L 0 10 Z', '');
    expect(result.subPaths).toHaveLength(1);
    expect(result.subPaths[0]!.closed).toBe(true);
    expect(result.subPaths[0]!.vertices).toHaveLength(4);
    expect(result.subPaths[0]!.vertices[0]).toMatchObject({
      x: 0,
      y: 0,
      handleIn: null,
      handleOut: null,
    });
  });

  it('parses C (cubic) into a vertex with handles', () => {
    const result = convertPathD('M 0 0 C 10 0 20 10 30 10', '');
    expect(result.subPaths).toHaveLength(1);
    const verts = result.subPaths[0]!.vertices;
    expect(verts).toHaveLength(2);
    expect(verts[0]!.handleOut).not.toBeNull();
    expect(verts[1]!.handleIn).not.toBeNull();
  });

  it('applies a transform string to the geometry', () => {
    const result = convertPathD('M 0 0 L 10 0', 'translate(5 5)');
    const verts = result.subPaths[0]!.vertices;
    expect(verts[0]).toMatchObject({ x: 5, y: 5 });
    expect(verts[1]).toMatchObject({ x: 15, y: 5 });
  });

  it('returns nonzero fillRule by default', () => {
    const result = convertPathD('M 0 0 L 1 0 Z', '');
    expect(result.fillRule).toBe('nonzero');
  });

  it('accepts evenodd fillRule when passed explicitly', () => {
    const result = convertPathD('M 0 0 L 1 0 Z', '', 'evenodd');
    expect(result.fillRule).toBe('evenodd');
  });

  it('expands H (horizontal lineTo) to a vertex with same y', () => {
    const result = convertPathD('M 0 0 H 10 Z', '');
    expect(result.subPaths[0]!.vertices).toHaveLength(2);
    expect(result.subPaths[0]!.vertices[1]).toMatchObject({ x: 10, y: 0 });
  });

  it('expands V (vertical lineTo) to a vertex with same x', () => {
    const result = convertPathD('M 5 0 V 10 Z', '');
    expect(result.subPaths[0]!.vertices).toHaveLength(2);
    expect(result.subPaths[0]!.vertices[1]).toMatchObject({ x: 5, y: 10 });
  });

  it('parses Q (quadratic) by upgrading to cubic with 2/3 conversion', () => {
    const result = convertPathD('M 0 0 Q 5 10 10 0', '');
    expect(result.subPaths).toHaveLength(1);
    const verts = result.subPaths[0]!.vertices;
    expect(verts).toHaveLength(2);
    // First vertex should carry an outgoing handle (Q's first cubic CP)
    expect(verts[0]!.handleOut).not.toBeNull();
    // Second vertex should carry an incoming handle
    expect(verts[1]!.handleIn).not.toBeNull();
    // Approximate position check: 2/3 from anchor to quadratic control
    expect(verts[0]!.handleOut!.x).toBeCloseTo((2 / 3) * 5, 2);
    expect(verts[0]!.handleOut!.y).toBeCloseTo((2 / 3) * 10, 2);
  });

  it('handles multiple closed subpaths in one d-string', () => {
    const result = convertPathD('M 0 0 L 10 0 Z M 20 0 L 30 0 Z', '');
    expect(result.subPaths).toHaveLength(2);
    expect(result.subPaths[0]!.closed).toBe(true);
    expect(result.subPaths[1]!.closed).toBe(true);
    expect(result.subPaths[1]!.vertices[0]).toMatchObject({ x: 20, y: 0 });
  });

  it('preserves an unclosed subpath at the tail', () => {
    const result = convertPathD('M 0 0 L 10 0', '');
    expect(result.subPaths).toHaveLength(1);
    expect(result.subPaths[0]!.closed).toBe(false);
  });
});
