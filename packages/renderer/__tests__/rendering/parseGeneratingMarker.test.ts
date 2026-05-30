/**
 * Unit tests for `parseGeneratingMarker` — the defensive parser the generating
 * overlay uses to turn opaque keyed-presence values into typed markers. It
 * accepts THREE shapes: the legacy `{ frameId, bounds? }`, the explicit
 * `{ kind: 'frame', id, bounds? }`, and the element skeleton
 * `{ kind: 'element', id, bounds?, shape }` (`shape` defaults to `'box'`). For
 * BOTH frame and element markers `bounds` is OPTIONAL — the renderer resolves
 * bounds live from the scene by id. Anything else → `null`.
 *
 * PixiJS is mocked minimally because the parser is exported from a module that
 * constructs a `Graphics` + `Container` at runtime; the parser itself never
 * touches pixi.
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
  return { Container, Graphics };
});

import { parseGeneratingMarker } from '../../src/rendering/GeneratingOverlayRenderer';

const BOUNDS = { x: 1, y: 2, width: 3, height: 4 };

describe('parseGeneratingMarker', () => {
  it('accepts the legacy { frameId, bounds } frame shape', () => {
    expect(parseGeneratingMarker({ frameId: 'f1', bounds: BOUNDS })).toEqual({
      kind: 'frame',
      id: 'f1',
      bounds: BOUNDS,
    });
  });

  it('accepts the legacy { frameId } frame shape WITHOUT bounds (resolved live)', () => {
    expect(parseGeneratingMarker({ frameId: 'f1b' })).toEqual({
      kind: 'frame',
      id: 'f1b',
      bounds: undefined,
    });
  });

  it('accepts the explicit { kind: "frame", id, bounds } shape', () => {
    expect(parseGeneratingMarker({ kind: 'frame', id: 'f2', bounds: BOUNDS })).toEqual({
      kind: 'frame',
      id: 'f2',
      bounds: BOUNDS,
    });
  });

  it('accepts the explicit { kind: "frame", id } shape WITHOUT bounds', () => {
    expect(parseGeneratingMarker({ kind: 'frame', id: 'f2b' })).toEqual({
      kind: 'frame',
      id: 'f2b',
      bounds: undefined,
    });
  });

  it('drops a malformed bounds object on a frame marker (bounds → undefined)', () => {
    expect(parseGeneratingMarker({ frameId: 'f3', bounds: { x: 1 } })).toEqual({
      kind: 'frame',
      id: 'f3',
      bounds: undefined,
    });
    expect(parseGeneratingMarker({ kind: 'frame', id: 'f3b', bounds: { x: 1 } })).toEqual({
      kind: 'frame',
      id: 'f3b',
      bounds: undefined,
    });
  });

  it('accepts an element skeleton marker with a box shape + bounds', () => {
    expect(
      parseGeneratingMarker({ kind: 'element', id: 'e1', bounds: BOUNDS, shape: 'box' }),
    ).toEqual({ kind: 'element', id: 'e1', bounds: BOUNDS, shape: 'box', filled: false, active: false });
  });

  it('accepts an element skeleton marker with a bars shape', () => {
    expect(
      parseGeneratingMarker({ kind: 'element', id: 'e1b', bounds: BOUNDS, shape: 'bars' }),
    ).toEqual({ kind: 'element', id: 'e1b', bounds: BOUNDS, shape: 'bars', filled: false, active: false });
  });

  it('accepts an element skeleton marker with an image shape (Stitch image placeholder)', () => {
    expect(
      parseGeneratingMarker({ kind: 'element', id: 'eImg', bounds: BOUNDS, shape: 'image' }),
    ).toEqual({ kind: 'element', id: 'eImg', bounds: BOUNDS, shape: 'image', filled: false, active: false });
  });

  it('accepts an image-shape element marker WITHOUT bounds (resolved live from scene)', () => {
    expect(parseGeneratingMarker({ kind: 'element', id: 'eImg2', shape: 'image' })).toEqual({
      kind: 'element',
      id: 'eImg2',
      bounds: undefined,
      shape: 'image',
      filled: false,
      active: false,
    });
  });

  it('accepts an element skeleton marker with a surface shape (flat container ghost)', () => {
    expect(
      parseGeneratingMarker({ kind: 'element', id: 'e1c', bounds: BOUNDS, shape: 'surface' }),
    ).toEqual({ kind: 'element', id: 'e1c', bounds: BOUNDS, shape: 'surface', filled: false, active: false });
  });

  it('accepts an element skeleton marker with a border shape (animated streak — parent)', () => {
    expect(
      parseGeneratingMarker({ kind: 'element', id: 'eB', bounds: BOUNDS, shape: 'border', filled: true }),
    ).toEqual({ kind: 'element', id: 'eB', bounds: BOUNDS, shape: 'border', filled: true, active: false });
  });

  it('accepts an element skeleton marker with a plainBorder shape (static outline — child)', () => {
    expect(
      parseGeneratingMarker({ kind: 'element', id: 'ePB', bounds: BOUNDS, shape: 'plainBorder' }),
    ).toEqual({ kind: 'element', id: 'ePB', bounds: BOUNDS, shape: 'plainBorder', filled: false, active: false });
  });

  it('carries filled:true through on a plainBorder element marker', () => {
    expect(
      parseGeneratingMarker({ kind: 'element', id: 'ePB2', bounds: BOUNDS, shape: 'plainBorder', filled: true }),
    ).toEqual({ kind: 'element', id: 'ePB2', bounds: BOUNDS, shape: 'plainBorder', filled: true, active: false });
  });

  it('accepts an element marker WITHOUT bounds (bounds resolved live from scene)', () => {
    expect(parseGeneratingMarker({ kind: 'element', id: 'e2', shape: 'box' })).toEqual({
      kind: 'element',
      id: 'e2',
      bounds: undefined,
      shape: 'box',
      filled: false,
      active: false,
    });
  });

  it('defaults shape to "box" when absent or unrecognized', () => {
    expect(parseGeneratingMarker({ kind: 'element', id: 'e3', bounds: BOUNDS })).toEqual({
      kind: 'element',
      id: 'e3',
      bounds: BOUNDS,
      shape: 'box',
      filled: false,
      active: false,
    });
    expect(parseGeneratingMarker({ kind: 'element', id: 'e3b', bounds: BOUNDS, shape: 'wat' })).toEqual({
      kind: 'element',
      id: 'e3b',
      bounds: BOUNDS,
      shape: 'box',
      filled: false,
      active: false,
    });
  });

  it('drops a malformed bounds object on an element marker', () => {
    expect(
      parseGeneratingMarker({ kind: 'element', id: 'e4', bounds: { x: 1 }, shape: 'box' }),
    ).toEqual({ kind: 'element', id: 'e4', bounds: undefined, shape: 'box', filled: false, active: false });
  });

  it('rejects malformed values', () => {
    expect(parseGeneratingMarker(null)).toBeNull();
    expect(parseGeneratingMarker(undefined)).toBeNull();
    expect(parseGeneratingMarker(42)).toBeNull();
    expect(parseGeneratingMarker('frame')).toBeNull();
    expect(parseGeneratingMarker({})).toBeNull();
    // explicit kind but non-string id
    expect(parseGeneratingMarker({ kind: 'element', id: 5, shape: 'box' })).toBeNull();
    // unknown kind
    expect(parseGeneratingMarker({ kind: 'mystery', id: 'x', bounds: BOUNDS })).toBeNull();
  });
});
