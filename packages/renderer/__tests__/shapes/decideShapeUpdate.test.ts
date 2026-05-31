// packages/renderer/__tests__/shapes/decideShapeUpdate.test.ts
import { describe, it, expect } from 'vitest';
import { decideShapeUpdate } from '../../src/shapes/BaseShape';
import type { NodeComponents } from '@repo/engine/nodes';

const wh = (width: number, height: number) => ({ width, height });

function touched(...keys: (keyof NodeComponents)[]): ReadonlySet<keyof NodeComponents> {
  return new Set(keys);
}

describe('decideShapeUpdate', () => {
  it('undefined touched → full update (all three)', () => {
    const d = decideShapeUpdate(undefined, wh(10, 10), wh(10, 10));
    expect(d).toEqual({ transform: true, geometry: true, effects: true });
  });

  it('{transform} + size unchanged → transform only, no geometry/effects', () => {
    const d = decideShapeUpdate(touched('transform'), wh(100, 50), wh(100, 50));
    expect(d).toEqual({ transform: true, geometry: false, effects: false });
  });

  it('{transform} + width changed → transform + geometry + effects', () => {
    const d = decideShapeUpdate(touched('transform'), wh(100, 50), wh(120, 50));
    expect(d).toEqual({ transform: true, geometry: true, effects: true });
  });

  it('{transform} + height changed → transform + geometry + effects', () => {
    const d = decideShapeUpdate(touched('transform'), wh(100, 50), wh(100, 80));
    expect(d).toEqual({ transform: true, geometry: true, effects: true });
  });

  it('{fills} → geometry only, no transform/effects', () => {
    const d = decideShapeUpdate(touched('fills'), wh(100, 50), wh(100, 50));
    expect(d).toEqual({ transform: false, geometry: true, effects: false });
  });

  it('{strokes} → geometry only', () => {
    const d = decideShapeUpdate(touched('strokes'), wh(100, 50), wh(100, 50));
    expect(d).toEqual({ transform: false, geometry: true, effects: false });
  });

  it('{cornerRadius} → geometry only', () => {
    const d = decideShapeUpdate(touched('cornerRadius'), wh(100, 50), wh(100, 50));
    expect(d).toEqual({ transform: false, geometry: true, effects: false });
  });

  it('{cornerSmoothing} → geometry only', () => {
    const d = decideShapeUpdate(touched('cornerSmoothing'), wh(100, 50), wh(100, 50));
    expect(d).toEqual({ transform: false, geometry: true, effects: false });
  });

  it('{points} → geometry only', () => {
    const d = decideShapeUpdate(touched('points'), wh(100, 50), wh(100, 50));
    expect(d).toEqual({ transform: false, geometry: true, effects: false });
  });

  it('{path} → geometry only', () => {
    const d = decideShapeUpdate(touched('path'), wh(100, 50), wh(100, 50));
    expect(d).toEqual({ transform: false, geometry: true, effects: false });
  });

  it('{text} → geometry only (text layout is the geometry)', () => {
    const d = decideShapeUpdate(touched('text'), wh(100, 50), wh(100, 50));
    expect(d).toEqual({ transform: false, geometry: true, effects: false });
  });

  it('{image} → geometry only', () => {
    const d = decideShapeUpdate(touched('image'), wh(100, 50), wh(100, 50));
    expect(d).toEqual({ transform: false, geometry: true, effects: false });
  });

  it('{arrowheads} → geometry only', () => {
    const d = decideShapeUpdate(touched('arrowheads'), wh(100, 50), wh(100, 50));
    expect(d).toEqual({ transform: false, geometry: true, effects: false });
  });

  it('{children} (clipContent / layout) → geometry only (frame clip rebuild)', () => {
    const d = decideShapeUpdate(touched('children'), wh(100, 50), wh(100, 50));
    expect(d).toEqual({ transform: false, geometry: true, effects: false });
  });

  it('safe-by-default: an unknown visual component forces geometry', () => {
    // Deny-list design: any key not explicitly transform/appearance/effects
    // redraws. Guards against a future component silently skipping its rebuild.
    const d = decideShapeUpdate(touched('variableBindings'), wh(100, 50), wh(100, 50));
    expect(d.geometry).toBe(true);
  });

  it('{effects} → effects only, no transform/geometry', () => {
    const d = decideShapeUpdate(touched('effects'), wh(100, 50), wh(100, 50));
    expect(d).toEqual({ transform: false, geometry: false, effects: true });
  });

  it('{appearance} → transform (applyTransform) only, no geometry/effects', () => {
    const d = decideShapeUpdate(touched('appearance'), wh(100, 50), wh(100, 50));
    expect(d).toEqual({ transform: true, geometry: false, effects: false });
  });

  it('empty touched set → nothing changes', () => {
    const d = decideShapeUpdate(touched(), wh(100, 50), wh(100, 50));
    expect(d).toEqual({ transform: false, geometry: false, effects: false });
  });

  it('{transform, fills} + size unchanged → transform + geometry, no effects', () => {
    const d = decideShapeUpdate(touched('transform', 'fills'), wh(100, 50), wh(100, 50));
    expect(d).toEqual({ transform: true, geometry: true, effects: false });
  });

  it('pure move: presence-style {transform} with identical w/h does NOT re-tessellate', () => {
    // This is the headline case: a drag/move writes the same w/h every frame.
    const d = decideShapeUpdate(touched('transform'), wh(200, 100), wh(200, 100));
    expect(d.geometry).toBe(false);
    expect(d.effects).toBe(false);
    expect(d.transform).toBe(true);
  });
});
