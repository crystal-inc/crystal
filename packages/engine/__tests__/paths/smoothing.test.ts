import { describe, it, expect } from 'vitest';
import {
  simplifyPath,
  fitCurve,
  smoothingToTolerance,
} from '../../src/paths/smoothing';

describe('simplifyPath (Ramer-Douglas-Peucker)', () => {
  it('returns endpoints for a straight line', () => {
    const points: [number, number][] = [
      [0, 0],
      [10, 10],
      [20, 20],
      [30, 30],
    ];
    const result = simplifyPath(points, 1);
    expect(result).toEqual([
      [0, 0],
      [30, 30],
    ]);
  });

  it('keeps points that deviate from the line', () => {
    const points: [number, number][] = [
      [0, 0],
      [50, 100],
      [100, 0],
    ];
    const result = simplifyPath(points, 1);
    expect(result.length).toBe(3);
  });

  it('returns all points with tolerance 0', () => {
    const points: [number, number][] = [
      [0, 0],
      [1, 1],
      [2, 0],
    ];
    const result = simplifyPath(points, 0);
    expect(result.length).toBe(3);
  });

  it('handles two-point input', () => {
    const points: [number, number][] = [
      [0, 0],
      [10, 10],
    ];
    const result = simplifyPath(points, 5);
    expect(result).toEqual([
      [0, 0],
      [10, 10],
    ]);
  });
});

describe('fitCurve', () => {
  it('returns PathVertex array from simplified points', () => {
    const points: [number, number][] = [
      [0, 0],
      [50, 100],
      [100, 0],
    ];
    const result = fitCurve(points);
    expect(result.length).toBeGreaterThanOrEqual(3);
    expect(result[0]!.x).toBe(0);
    expect(result[0]!.y).toBe(0);
  });

  it('returns straight vertices for collinear points', () => {
    const points: [number, number][] = [
      [0, 0],
      [50, 50],
      [100, 100],
    ];
    const result = fitCurve(points);
    for (const v of result) {
      expect(v.vertexType).toBe('straight');
    }
  });
});

describe('smoothingToTolerance', () => {
  it('maps 0% to 0.5', () => {
    expect(smoothingToTolerance(0)).toBe(0.5);
  });

  it('maps 100% to 50', () => {
    expect(smoothingToTolerance(100)).toBe(50);
  });

  it('maps 50% to 25.25', () => {
    expect(smoothingToTolerance(50)).toBe(25.25);
  });
});
