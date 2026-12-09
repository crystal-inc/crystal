import { describe, it, expect } from 'vitest';
import { shapeToD } from '../../src/svg-import/shapeToD';

describe('shapeToD', () => {
  it('rect → M x y H ... V ... H ... Z', () => {
    const d = shapeToD('rect', { x: '10', y: '20', width: '30', height: '40' });
    expect(d).toBe('M 10 20 H 40 V 60 H 10 Z');
  });

  it('rect with rx produces 4 arc corners', () => {
    const d = shapeToD('rect', {
      x: '0',
      y: '0',
      width: '20',
      height: '10',
      rx: '2',
    });
    expect(d).toContain('A 2 2');
    expect(d).toMatch(/Z$/);
  });

  it('circle → arc-based path', () => {
    const d = shapeToD('circle', { cx: '10', cy: '10', r: '5' });
    expect(d).toContain('A 5 5');
    expect(d).toMatch(/Z$/);
  });

  it('ellipse → arc-based path', () => {
    const d = shapeToD('ellipse', { cx: '10', cy: '10', rx: '8', ry: '4' });
    expect(d).toContain('A 8 4');
  });

  it('line → M to L (open)', () => {
    const d = shapeToD('line', { x1: '0', y1: '0', x2: '10', y2: '5' });
    expect(d).toBe('M 0 0 L 10 5');
  });

  it('polyline → M then L sequence (open)', () => {
    const d = shapeToD('polyline', { points: '0,0 10,0 10,10' });
    expect(d).toBe('M 0 0 L 10 0 L 10 10');
  });

  it('polygon → M then L sequence with Z (closed)', () => {
    const d = shapeToD('polygon', { points: '0,0 10,0 10,10' });
    expect(d).toBe('M 0 0 L 10 0 L 10 10 Z');
  });

  it('returns null for unsupported tag', () => {
    expect(shapeToD('foo' as any, {})).toBeNull();
  });
});
