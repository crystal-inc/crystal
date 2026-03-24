import { describe, it, expect } from 'vitest';
import { computeResize, computeRotate } from '../../src/geometry/transform';

describe('computeResize', () => {
  it('resizes east handle', () => {
    const startNodes = new Map([
      ['a', { x: 0, y: 0, width: 100, height: 100, rotation: 0 }],
    ]);
    const startBounds = { x: 0, y: 0, width: 100, height: 100 };
    const result = computeResize(startNodes, startBounds, 'e', { x: 50, y: 0 }, {
      shift: false,
      alt: false,
    });
    expect(result.get('a')!.width).toBe(150);
  });

  it('flips when dragged past opposite edge', () => {
    const startNodes = new Map([
      ['a', { x: 0, y: 0, width: 100, height: 100, rotation: 0 }],
    ]);
    const startBounds = { x: 0, y: 0, width: 100, height: 100 };
    const result = computeResize(startNodes, startBounds, 'e', { x: -200, y: 0 }, {
      shift: false,
      alt: false,
    });
    expect(result.get('a')!.width).toBeGreaterThan(0);
  });
});

describe('computeRotate', () => {
  it('rotates nodes around center', () => {
    const startNodes = new Map([
      ['a', { x: 0, y: 0, width: 100, height: 100, rotation: 0 }],
    ]);
    const center = { x: 50, y: 50 };
    const startAngle = 0;
    const cursor = { x: 50, y: 0 };
    const result = computeRotate(startNodes, center, startAngle, cursor, false);
    expect(result.get('a')!.rotation).toBeDefined();
  });
});
