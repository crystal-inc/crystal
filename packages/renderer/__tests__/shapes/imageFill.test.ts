import { describe, it, expect, vi } from 'vitest';

// Mock pixi.js: we only need Matrix (real-ish), and the constructors helpers.ts
// imports. drawFills never touches a GL context with our Graphics stub.
vi.mock('pixi.js', () => ({
  Container: class {},
  Graphics: class {},
  FillGradient: class {},
  Texture: class { static EMPTY = {}; },
  Matrix: class {
    a: number; b: number; c: number; d: number; tx: number; ty: number;
    constructor(a = 1, b = 0, c = 0, d = 1, tx = 0, ty = 0) {
      this.a = a; this.b = b; this.c = c; this.d = d; this.tx = tx; this.ty = ty;
    }
  },
}));

import { drawFills, type PatternFillOptions } from '../../src/shapes/helpers';
import type { Fill, ImagePaint } from '@repo/paint';
import type { ImageTextureCache } from '../../src/traits/ImageTextureCache';

/** A Graphics stub that records fill() payloads. */
function makeGraphics() {
  const fills: Array<Record<string, unknown>> = [];
  const g = {
    fills,
    blendMode: 'normal',
    fill(opts: Record<string, unknown>) { fills.push(opts); return this; },
    addChild: vi.fn(),
  };
  return g;
}

function imageFill(scaleMode: ImagePaint['scaleMode'] = 'fill'): Fill {
  return {
    paint: { type: 'image', imageHash: 'h', scaleMode },
    opacity: 1,
    visible: true,
  };
}

const NEUTRAL_GREY = 0xe8e8e8; // rgbaToPixi of the placeholder (0.91 → 232 = 0xE8)

describe('drawFills with an image paint', () => {
  it('draws a neutral placeholder solid while the texture is loading', () => {
    const g = makeGraphics();
    const cache = { getOrLoad: vi.fn(() => null) } as unknown as ImageTextureCache;
    const opts: PatternFillOptions = {
      patternCache: {} as never,
      width: 100,
      height: 80,
      image: { cache, getImage: () => new Uint8Array([1]), requestRender: vi.fn() },
    };

    drawFills(g as never, [imageFill()], () => {}, opts);

    expect(g.fills).toHaveLength(1);
    // Placeholder is a flat color fill (no texture).
    expect(g.fills[0]).toHaveProperty('color', NEUTRAL_GREY);
    expect(g.fills[0]).not.toHaveProperty('texture');
  });

  it('fills with the texture + a scale-mode matrix once it resolves', () => {
    const g = makeGraphics();
    const texture = { width: 200, height: 100 };
    const cache = { getOrLoad: vi.fn(() => texture) } as unknown as ImageTextureCache;
    const opts: PatternFillOptions = {
      patternCache: {} as never,
      width: 100,
      height: 80,
      image: { cache, getImage: () => new Uint8Array([1]), requestRender: vi.fn() },
    };

    drawFills(g as never, [imageFill('fit')], () => {}, opts);

    expect(g.fills).toHaveLength(1);
    expect(g.fills[0]).toHaveProperty('texture', texture);
    expect(g.fills[0]).toHaveProperty('matrix');
    // 'fit' = contain: uniform scale = min(100/200, 80/100) = 0.5
    const matrix = g.fills[0]!.matrix as { a: number; d: number };
    expect(matrix.a).toBeCloseTo(0.5);
    expect(matrix.d).toBeCloseTo(0.5);
  });

  it('falls back to the placeholder when no image seam is wired', () => {
    const g = makeGraphics();
    const opts: PatternFillOptions = {
      patternCache: {} as never,
      width: 100,
      height: 80,
      // no `image` field
    };

    drawFills(g as never, [imageFill()], () => {}, opts);

    expect(g.fills).toHaveLength(1);
    expect(g.fills[0]).toHaveProperty('color', NEUTRAL_GREY);
  });

  it("'fill' scale mode covers the box (max scale)", () => {
    const g = makeGraphics();
    const texture = { width: 200, height: 100 };
    const cache = { getOrLoad: vi.fn(() => texture) } as unknown as ImageTextureCache;
    const opts: PatternFillOptions = {
      patternCache: {} as never,
      width: 100,
      height: 80,
      image: { cache, getImage: () => new Uint8Array([1]), requestRender: vi.fn() },
    };

    drawFills(g as never, [imageFill('fill')], () => {}, opts);

    // cover: max(100/200, 80/100) = max(0.5, 0.8) = 0.8
    const matrix = g.fills[0]!.matrix as { a: number; d: number };
    expect(matrix.a).toBeCloseTo(0.8);
    expect(matrix.d).toBeCloseTo(0.8);
  });
});
