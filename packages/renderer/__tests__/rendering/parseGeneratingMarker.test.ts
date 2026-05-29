/**
 * Unit tests for `parseGeneratingMarker` — the defensive parser the generating
 * overlay uses to turn opaque keyed-presence values into typed markers. It
 * accepts THREE shapes: the legacy `{ frameId, bounds }`, the explicit
 * `{ kind: 'frame', id, bounds }`, and the new element skeleton
 * `{ kind: 'element', id, bounds?, shape }` (`shape` defaults to `'box'`).
 * Anything else → `null`.
 *
 * PixiJS is mocked minimally because the parser is exported from a module that
 * constructs a `Graphics` + a `HalftoneWaveFilter` at runtime; the parser itself
 * never touches pixi. The mock also covers the filter so a light "constructs
 * without throwing" smoke test for `HalftoneWaveFilter` can run without a GPU.
 */

import { describe, it, expect, vi } from 'vitest';

vi.mock('pixi.js', () => {
  class Container {
    interactive = false;
    mask: unknown = null;
    filters: unknown[] = [];
    children: unknown[] = [];
    addChild(c: unknown): void { this.children.push(c); }
    destroy(): void {}
  }
  class Graphics {
    interactive = false;
    mask: unknown = null;
    clear(): this { return this; }
    rect(): this { return this; }
    roundRect(): this { return this; }
    circle(): this { return this; }
    poly(): this { return this; }
    fill(): this { return this; }
    stroke(): this { return this; }
    destroy(): void {}
  }
  // Halftone filter mock: the renderer constructs a `HalftoneWaveFilter`
  // (extends `Filter`) which calls `GlProgram.from(...)` and `super({ resources })`.
  // PixiJS wraps each `{ key: { value, type } }` resource map into a UniformGroup
  // exposing the live values under `.uniforms` — we mirror that wrapping so the
  // filter's `setTime` / `setFade` / `setSpacing` setters work.
  class Filter {
    resources: Record<string, { uniforms: Record<string, unknown> }> = {};
    constructor(opts: {
      resources: Record<string, Record<string, { value: unknown; type: string }>>;
    }) {
      for (const [groupKey, descriptors] of Object.entries(opts.resources)) {
        const uniforms: Record<string, unknown> = {};
        for (const [k, d] of Object.entries(descriptors)) uniforms[k] = d.value;
        this.resources[groupKey] = { uniforms };
      }
    }
    destroy(): void {}
  }
  const GlProgram = { from: () => ({}) };
  return { Container, Graphics, Filter, GlProgram };
});

import { parseGeneratingMarker } from '../../src/rendering/GeneratingOverlayRenderer';
import { HalftoneWaveFilter } from '../../src/rendering/HalftoneWaveFilter';

const BOUNDS = { x: 1, y: 2, width: 3, height: 4 };

describe('HalftoneWaveFilter', () => {
  it('constructs without throwing and exposes uniform setters', () => {
    const filter = new HalftoneWaveFilter(14);
    expect(() => filter.setTime(1.5)).not.toThrow();
    expect(() => filter.setFade(0.5)).not.toThrow();
    expect(() => filter.setSpacing(18)).not.toThrow();
  });
});

describe('parseGeneratingMarker', () => {
  it('accepts the legacy { frameId, bounds } frame shape', () => {
    expect(parseGeneratingMarker({ frameId: 'f1', bounds: BOUNDS })).toEqual({
      kind: 'frame',
      id: 'f1',
      bounds: BOUNDS,
    });
  });

  it('accepts the explicit { kind: "frame", id, bounds } shape', () => {
    expect(parseGeneratingMarker({ kind: 'frame', id: 'f2', bounds: BOUNDS })).toEqual({
      kind: 'frame',
      id: 'f2',
      bounds: BOUNDS,
    });
  });

  it('accepts an element skeleton marker with a box shape + bounds', () => {
    expect(
      parseGeneratingMarker({ kind: 'element', id: 'e1', bounds: BOUNDS, shape: 'box' }),
    ).toEqual({ kind: 'element', id: 'e1', bounds: BOUNDS, shape: 'box' });
  });

  it('accepts an element skeleton marker with a bars shape', () => {
    expect(
      parseGeneratingMarker({ kind: 'element', id: 'e1b', bounds: BOUNDS, shape: 'bars' }),
    ).toEqual({ kind: 'element', id: 'e1b', bounds: BOUNDS, shape: 'bars' });
  });

  it('accepts an element marker WITHOUT bounds (bounds resolved live from scene)', () => {
    expect(parseGeneratingMarker({ kind: 'element', id: 'e2', shape: 'box' })).toEqual({
      kind: 'element',
      id: 'e2',
      bounds: undefined,
      shape: 'box',
    });
  });

  it('defaults shape to "box" when absent or unrecognized', () => {
    expect(parseGeneratingMarker({ kind: 'element', id: 'e3', bounds: BOUNDS })).toEqual({
      kind: 'element',
      id: 'e3',
      bounds: BOUNDS,
      shape: 'box',
    });
    expect(parseGeneratingMarker({ kind: 'element', id: 'e3b', bounds: BOUNDS, shape: 'wat' })).toEqual({
      kind: 'element',
      id: 'e3b',
      bounds: BOUNDS,
      shape: 'box',
    });
  });

  it('drops a malformed bounds object on an element marker', () => {
    expect(
      parseGeneratingMarker({ kind: 'element', id: 'e4', bounds: { x: 1 }, shape: 'box' }),
    ).toEqual({ kind: 'element', id: 'e4', bounds: undefined, shape: 'box' });
  });

  it('rejects malformed values', () => {
    expect(parseGeneratingMarker(null)).toBeNull();
    expect(parseGeneratingMarker(undefined)).toBeNull();
    expect(parseGeneratingMarker(42)).toBeNull();
    expect(parseGeneratingMarker('frame')).toBeNull();
    expect(parseGeneratingMarker({})).toBeNull();
    // frame shape but bounds missing/invalid
    expect(parseGeneratingMarker({ frameId: 'f' })).toBeNull();
    expect(parseGeneratingMarker({ frameId: 'f', bounds: { x: 1 } })).toBeNull();
    expect(parseGeneratingMarker({ kind: 'frame', id: 'f' })).toBeNull();
    // explicit kind but non-string id
    expect(parseGeneratingMarker({ kind: 'element', id: 5, shape: 'box' })).toBeNull();
    // unknown kind
    expect(parseGeneratingMarker({ kind: 'mystery', id: 'x', bounds: BOUNDS })).toBeNull();
  });
});
