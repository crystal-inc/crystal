import { describe, it, expect } from 'vitest';
import { convertPathD } from '../../src/svg-import/convertPath';

describe('convertPathD', () => {
  it('parses M/L into straight vertices', () => {
    const result = convertPathD('M 0 0 L 10 0 L 10 10 L 0 10 Z', '');
    expect(result.subPaths).toHaveLength(1);
    expect(result.subPaths[0]!.closed).toBe(true);
    expect(result.subPaths[0]!.vertices).toHaveLength(4);
    expect(result.subPaths[0]!.vertices[0]).toMatchObject({ x: 0, y: 0, handleIn: null, handleOut: null });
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
});
