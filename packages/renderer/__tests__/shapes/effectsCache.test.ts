// packages/renderer/__tests__/shapes/effectsCache.test.ts
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Container, Graphics, Texture } from 'pixi.js';
import { createNode } from '@repo/engine/nodes';
import type { Effect } from '@repo/paint';
import {
  applyEffects,
  computeCacheKey,
  steppedCacheResolution,
  shouldCacheShape,
  cacheBoundsWithinCap,
  refreshEffectCacheTexture,
  teardownEffectCache,
} from '../../src/shapes/applyEffects';

// `steppedCacheResolution` and `cacheBoundsWithinCap` multiply by the device
// pixel ratio. Pin it to 1 so the maths is deterministic in jsdom/node.
const originalDPR = (globalThis as { devicePixelRatio?: number }).devicePixelRatio;
beforeEach(() => {
  vi.stubGlobal('window', { devicePixelRatio: 1 });
});
afterEach(() => {
  vi.unstubAllGlobals();
  if (originalDPR !== undefined) {
    (globalThis as { devicePixelRatio?: number }).devicePixelRatio = originalDPR;
  }
});

const dropShadow = (over: Partial<Effect> = {}): Effect => ({
  type: 'dropShadow',
  visible: true,
  radius: 10,
  color: { r: 0, g: 0, b: 0, a: 0.5 },
  offset: { x: 0, y: 4 },
  spread: 0,
  ...over,
});

const layerBlur = (over: Partial<Effect> = {}): Effect => ({
  type: 'blur',
  visible: true,
  radius: 100,
  ...over,
});

describe('computeCacheKey', () => {
  it('same visible effects + same size → identical key', () => {
    const a = computeCacheKey([dropShadow()], 100, 50);
    const b = computeCacheKey([dropShadow()], 100, 50);
    expect(a).toBe(b);
  });

  it('size change → different key', () => {
    const a = computeCacheKey([dropShadow()], 100, 50);
    const b = computeCacheKey([dropShadow()], 120, 50);
    expect(a).not.toBe(b);
  });

  it('radius / color / offset / spread change → different key', () => {
    const base = computeCacheKey([dropShadow()], 100, 50);
    expect(computeCacheKey([dropShadow({ radius: 20 })], 100, 50)).not.toBe(base);
    expect(computeCacheKey([dropShadow({ color: { r: 1, g: 0, b: 0, a: 1 } })], 100, 50)).not.toBe(base);
    expect(computeCacheKey([dropShadow({ offset: { x: 8, y: 4 } })], 100, 50)).not.toBe(base);
    expect(computeCacheKey([dropShadow({ spread: 5 })], 100, 50)).not.toBe(base);
  });

  it('invisible effects are excluded from the key', () => {
    const withInvisible = computeCacheKey(
      [dropShadow(), dropShadow({ visible: false, radius: 999 })],
      100,
      50,
    );
    const withoutInvisible = computeCacheKey([dropShadow()], 100, 50);
    expect(withInvisible).toBe(withoutInvisible);
  });
});

describe('steppedCacheResolution', () => {
  it('scale ≤ 1 bakes at 1× (dpr=1)', () => {
    expect(steppedCacheResolution(1)).toBe(1);
    expect(steppedCacheResolution(0.5)).toBe(1);
    expect(steppedCacheResolution(0.1)).toBe(1);
  });

  it('steps UP to the next power-of-2 of the zoom (texture stays ~1:1 with the screen)', () => {
    expect(steppedCacheResolution(1.4)).toBe(2); // (1, 2] → 2
    expect(steppedCacheResolution(2)).toBe(2);
    expect(steppedCacheResolution(2.1)).toBe(4); // (2, 4] → 4
    expect(steppedCacheResolution(3)).toBe(4);
    expect(steppedCacheResolution(4)).toBe(4);
    expect(steppedCacheResolution(10.8)).toBe(16); // (8, 16] → 16
  });

  it('clamps to the resolution cap (16) — the 4096px texture cap is the real limiter', () => {
    expect(steppedCacheResolution(50)).toBe(16);
    expect(steppedCacheResolution(1000)).toBe(16);
  });

  it('is idempotent within a power-of-2 band (no re-cache thrash)', () => {
    // Everything in (1, 2] maps to the same value → no step change → no re-bake.
    const band = [1.1, 1.5, 1.9, 2].map(steppedCacheResolution);
    expect(new Set(band)).toEqual(new Set([2]));
    // (2, 4] all map to 4.
    const band2 = [2.1, 3, 3.9, 4].map(steppedCacheResolution);
    expect(new Set(band2)).toEqual(new Set([4]));
  });

  it('multiplies by device pixel ratio', () => {
    vi.stubGlobal('window', { devicePixelRatio: 2 });
    expect(steppedCacheResolution(1)).toBe(2); // 1 step * dpr 2
    expect(steppedCacheResolution(5)).toBe(16); // step 8 * dpr 2
  });

  it('handles invalid scale (0 / NaN / Infinity) by treating it as 1×', () => {
    expect(steppedCacheResolution(0)).toBe(1);
    expect(steppedCacheResolution(NaN)).toBe(1);
    expect(steppedCacheResolution(Infinity)).toBe(1);
  });
});

describe('shouldCacheShape', () => {
  const visibleShadow = [dropShadow()];

  it('leaf (rect) with a visible effect → cache', () => {
    const rect = createNode('rect', { transform: { width: 100, height: 100 } });
    expect(shouldCacheShape(rect, visibleShadow)).toBe(true);
  });

  it('leaf (ellipse) with a visible effect → cache', () => {
    const ellipse = createNode('ellipse', { transform: { width: 100, height: 100 } });
    expect(shouldCacheShape(ellipse, visibleShadow)).toBe(true);
  });

  it('frame (accepts children) → never cache (would freeze live children)', () => {
    const frame = createNode('frame', { transform: { width: 100, height: 100 } });
    expect(shouldCacheShape(frame, visibleShadow)).toBe(false);
  });

  it('section (accepts children) → never cache', () => {
    const section = createNode('section', { transform: { width: 100, height: 100 } });
    expect(shouldCacheShape(section, visibleShadow)).toBe(false);
  });

  it('leaf with no visible effect → no cache', () => {
    const rect = createNode('rect', { transform: { width: 100, height: 100 } });
    expect(shouldCacheShape(rect, [])).toBe(false);
    expect(shouldCacheShape(rect, [dropShadow({ visible: false })])).toBe(false);
  });

  it('leaf with a layer blur → bakes (blur is no longer live)', () => {
    const rect = createNode('rect', { transform: { width: 100, height: 100 } });
    expect(shouldCacheShape(rect, [layerBlur()])).toBe(true);
  });

  it('text with a layer blur → live (glyphs are siblings; the root blur cannot bake)', () => {
    const text = createNode('text', { transform: { width: 200, height: 40 } });
    expect(shouldCacheShape(text, [layerBlur()])).toBe(false);
    // Text with only shadows still bakes — shadow children ARE bake-capturable.
    expect(shouldCacheShape(text, [dropShadow()])).toBe(true);
  });
});

describe('cacheBoundsWithinCap', () => {
  it('small shape at 1× → within cap', () => {
    const rect = createNode('rect', {
      transform: { width: 200, height: 200 },
      effects: { effects: [dropShadow({ radius: 10 })] },
    });
    expect(cacheBoundsWithinCap(rect, 1)).toBe(true);
  });

  it('shape whose padded box exceeds 4096 at the chosen resolution → over cap', () => {
    // 3000 + padding, at resolution 2 → > 4096 px.
    const rect = createNode('rect', {
      transform: { width: 3000, height: 200 },
      effects: { effects: [dropShadow({ radius: 10 })] },
    });
    expect(cacheBoundsWithinCap(rect, 2)).toBe(false);
  });

  it('borderline shape: same node passes at 1× but fails at higher resolution', () => {
    const rect = createNode('rect', {
      transform: { width: 3000, height: 200 },
      effects: { effects: [dropShadow({ radius: 10 })] },
    });
    expect(cacheBoundsWithinCap(rect, 1)).toBe(true);
    expect(cacheBoundsWithinCap(rect, 2)).toBe(false);
  });

  it('effect padding (radius + spread + offset) counts toward the cap', () => {
    // A 4000-wide node with no effect padding is right at the boundary at 1×.
    const tight = createNode('rect', {
      transform: { width: 4096, height: 100 },
      effects: { effects: [{ ...dropShadow(), radius: 0, spread: 0, offset: { x: 0, y: 0 } }] },
    });
    expect(cacheBoundsWithinCap(tight, 1)).toBe(true);
    // Same node but a big blur radius pushes the padded box over the cap.
    const padded = createNode('rect', {
      transform: { width: 4096, height: 100 },
      effects: { effects: [dropShadow({ radius: 100 })] },
    });
    expect(cacheBoundsWithinCap(padded, 1)).toBe(false);
  });
});

describe('applyEffects — shadow crash-prevention invariant', () => {
  // The blank-canvas bug: a shadow child's LIVE BlurFilter, collected during the stage
  // render, deterministically corrupts PixiJS's batcher. The invariant every path must
  // keep: a filtered shadow child is NEVER live — it's either inside a cached whole
  // container OR cached on its own.
  const shadowChild = (container: Container): Container | undefined =>
    container.children.find((c) => c.label === '__shadow') as Container | undefined;

  it('LEAF with a renderer → baked to a flat __effectCache sprite (no render group, no nesting)', () => {
    const node = createNode('rect', { transform: { width: 100, height: 100 } });
    const container = new Container();
    const generateTexture = vi.fn(() => Texture.EMPTY);
    const renderer = { generateTexture } as unknown as Parameters<typeof applyEffects>[4];
    const cached = applyEffects(container, [dropShadow()], node, 1, renderer);
    expect(cached).toBe(true);
    expect(generateTexture).toHaveBeenCalledTimes(1);
    // The bake is a plain Sprite — NOT cacheAsTexture (a render group would
    // mis-render under a clipping frame's mask in PixiJS 8.18.1).
    expect(container.isCachedAsTexture).toBe(false);
    expect(container.children.some((c) => c.label === '__effectCache')).toBe(true);
    // Shadow baked into the sprite, never separately cached (no nesting).
    expect(shadowChild(container)?.isCachedAsTexture).toBe(false);
  });

  it('LEAF without a renderer (no bake possible) → shadow individually cached, never live', () => {
    const node = createNode('rect', { transform: { width: 100, height: 100 } });
    const container = new Container();
    const cached = applyEffects(container, [dropShadow()], node, 1);
    expect(cached).toBe(false);
    expect(shadowChild(container)?.isCachedAsTexture).toBe(true);
  });

  it('OVERSIZED LEAF (whole-container cache declined) → shadow individually cached, never live', () => {
    // 3000-wide leaf at zoom 2× → padded texture over the 4096 cap → container cache declined.
    // Regression guard: the per-shadow fallback must still bake it (no live BlurFilter).
    const node = createNode('rect', { transform: { width: 3000, height: 200 } });
    const container = new Container();
    const cached = applyEffects(container, [dropShadow()], node, 2);
    expect(cached).toBe(false);
    expect(container.isCachedAsTexture).toBe(false);
    expect(shadowChild(container)?.isCachedAsTexture).toBe(true);
  });

  it('CONTAINER node (frame) → shadow individually cached (live children stay live)', () => {
    const node = createNode('frame', { transform: { width: 100, height: 100 } });
    const container = new Container();
    const cached = applyEffects(container, [dropShadow()], node, 1);
    expect(cached).toBe(false);
    expect(container.isCachedAsTexture).toBe(false);
    expect(shadowChild(container)?.isCachedAsTexture).toBe(true);
  });
});

type MockRenderer = Parameters<typeof applyEffects>[4];

/** Container with a main Graphics child, like every BaseShape constructs. */
const shapeContainer = (): { container: Container; graphics: Graphics } => {
  const container = new Container();
  const graphics = new Graphics();
  container.addChild(graphics);
  return { container, graphics };
};

describe('applyEffects — layer-blur baking', () => {
  it('vector leaf with a layer blur → baked; the blur filter sits on the GRAPHICS child, not the container', () => {
    const node = createNode('rect', { transform: { width: 100, height: 100 } });
    const { container, graphics } = shapeContainer();
    const generateTexture = vi.fn(() => Texture.EMPTY);
    const cached = applyEffects(container, [layerBlur()], node, 1, { generateTexture } as unknown as MockRenderer);
    expect(cached).toBe(true);
    expect(generateTexture).toHaveBeenCalledTimes(1);
    // `generateTexture` does not apply ROOT filters — the blur must live on a child.
    expect(container.filters ?? null).toBeNull();
    expect(Array.isArray(graphics.filters) ? graphics.filters.length : graphics.filters ? 1 : 0).toBe(1);
  });

  it('bake frame is padded with the EFFECTIVE blur radius (radius × figma factor × 4)', () => {
    // radius 100 → effective strength 32 → pad = ceil(32 * 4) = 128.
    const node = createNode('rect', { transform: { width: 100, height: 100 } });
    const { container } = shapeContainer();
    const generateTexture = vi.fn((_opts: unknown) => Texture.EMPTY);
    applyEffects(container, [layerBlur({ radius: 100 })], node, 1, { generateTexture } as unknown as MockRenderer);
    const arg = generateTexture.mock.calls[0]![0] as { frame: { x: number; y: number; width: number } };
    expect(arg.frame.x).toBe(-128);
    expect(arg.frame.y).toBe(-128);
    expect(arg.frame.width).toBe(100 + 128 * 2);
  });

  it('zoom within the same power-of-2 band → NO re-bake; crossing a band → one re-bake', () => {
    const node = createNode('rect', { transform: { width: 100, height: 100 } });
    const { container } = shapeContainer();
    const generateTexture = vi.fn(() => Texture.EMPTY);
    const renderer = { generateTexture } as unknown as MockRenderer;
    applyEffects(container, [layerBlur()], node, 2.1, renderer); // band (2, 4]
    applyEffects(container, [layerBlur()], node, 3, renderer);   // same band
    applyEffects(container, [layerBlur()], node, 3.9, renderer); // same band
    expect(generateTexture).toHaveBeenCalledTimes(1);
    applyEffects(container, [layerBlur()], node, 4.5, renderer); // band (4, 8] → re-bake
    expect(generateTexture).toHaveBeenCalledTimes(2);
  });
});

describe('applyEffects — texture lifecycle', () => {
  it('teardownEffectCache destroys the baked RenderTexture (no GPU leak on shape destroy)', () => {
    const node = createNode('rect', { transform: { width: 100, height: 100 } });
    const { container } = shapeContainer();
    const texture = new Texture();
    const generateTexture = vi.fn(() => texture);
    applyEffects(container, [dropShadow()], node, 1, { generateTexture } as unknown as MockRenderer);
    expect(container.children.some((c) => c.label === '__effectCache')).toBe(true);

    teardownEffectCache(container);
    expect(texture.destroyed).toBe(true);
    expect(container.children.some((c) => c.label === '__effectCache')).toBe(false);
  });

  it('content refresh re-bakes at the CLAMPED resolution, never the raw zoom band', () => {
    // 3000-wide leaf → padded frame over 4096/2 logical px. At zoom 2 the band
    // is 2 but the 4096px texture cap clamps the bake below it. A fills-only
    // edit (refreshEffectCacheTexture) must re-bake at the SAME clamped value —
    // baking at the band key would allocate a texture over the GPU cap.
    const node = createNode('rect', { transform: { width: 3000, height: 200 } });
    const { container } = shapeContainer();
    const generateTexture = vi.fn((_opts: unknown) => Texture.EMPTY);
    const renderer = { generateTexture } as unknown as MockRenderer;
    applyEffects(container, [dropShadow()], node, 2, renderer);
    const first = generateTexture.mock.calls[0]![0] as { resolution: number; frame: { width: number } };
    expect(first.resolution).toBeLessThan(2);
    expect(first.resolution * first.frame.width).toBeLessThanOrEqual(4096 + 1e-6);

    refreshEffectCacheTexture(container, node, renderer as never);
    expect(generateTexture).toHaveBeenCalledTimes(2);
    const second = generateTexture.mock.calls[1]![0] as { resolution: number };
    expect(second.resolution).toBe(first.resolution);
  });
});
