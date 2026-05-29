/**
 * Unit tests for `parseGeneratingMarker` — the defensive parser the generating
 * overlay uses to turn opaque keyed-presence values into typed markers. It
 * accepts THREE shapes: the legacy `{ frameId, bounds }`, the explicit
 * `{ kind: 'frame', id, bounds }`, and the new element skeleton
 * `{ kind: 'element', id, bounds?, phase }`. Anything else → `null`.
 *
 * PixiJS is mocked minimally because the parser is exported from a module that
 * constructs a `Graphics` at runtime; the parser itself never touches pixi.
 */

import { describe, it, expect, vi } from 'vitest';

vi.mock('pixi.js', () => {
  class Container {
    interactive = false;
    children: unknown[] = [];
    addChild(c: unknown): void { this.children.push(c); }
    destroy(): void {}
  }
  class Graphics {
    interactive = false;
    clear(): this { return this; }
    roundRect(): this { return this; }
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

  it('accepts the explicit { kind: "frame", id, bounds } shape', () => {
    expect(parseGeneratingMarker({ kind: 'frame', id: 'f2', bounds: BOUNDS })).toEqual({
      kind: 'frame',
      id: 'f2',
      bounds: BOUNDS,
    });
  });

  it('accepts an element skeleton marker with bounds', () => {
    expect(
      parseGeneratingMarker({ kind: 'element', id: 'e1', bounds: BOUNDS, phase: 'skeleton' }),
    ).toEqual({ kind: 'element', id: 'e1', bounds: BOUNDS, phase: 'skeleton' });
  });

  it('accepts an element marker WITHOUT bounds (bounds resolved live from scene)', () => {
    expect(parseGeneratingMarker({ kind: 'element', id: 'e2', phase: 'settling' })).toEqual({
      kind: 'element',
      id: 'e2',
      bounds: undefined,
      phase: 'settling',
    });
  });

  it('drops a malformed bounds object on an element marker', () => {
    expect(
      parseGeneratingMarker({ kind: 'element', id: 'e3', bounds: { x: 1 }, phase: 'skeleton' }),
    ).toEqual({ kind: 'element', id: 'e3', bounds: undefined, phase: 'skeleton' });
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
    // element shape but no/invalid phase
    expect(parseGeneratingMarker({ kind: 'element', id: 'e' })).toBeNull();
    expect(parseGeneratingMarker({ kind: 'element', id: 'e', phase: 'done' })).toBeNull();
    // explicit kind but non-string id
    expect(parseGeneratingMarker({ kind: 'element', id: 5, phase: 'skeleton' })).toBeNull();
    // unknown kind
    expect(parseGeneratingMarker({ kind: 'mystery', id: 'x', bounds: BOUNDS })).toBeNull();
  });
});
