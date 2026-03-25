import { describe, it, expect } from 'vitest';
import { screenToWorld } from '../../src/geometry/coordinates';

describe('screenToWorld', () => {
  it('converts screen to world coords with default viewport', () => {
    const result = screenToWorld(100, 200, { x: 0, y: 0, scale: 1 });
    expect(result).toEqual({ x: 100, y: 200 });
  });

  it('accounts for viewport offset and scale', () => {
    const result = screenToWorld(200, 300, { x: 50, y: 100, scale: 2 });
    expect(result).toEqual({ x: 75, y: 100 });
  });
});
