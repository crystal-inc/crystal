import { BlurFilter, Container, Graphics, type Filter } from 'pixi.js';
import { getGeometryConfig, getParentingConfig, type BaseNode } from '@repo/engine/nodes';
import { getEffectPadding } from '@repo/engine/geometry';
import { rgbaToPixi, BLACK, WHITE, type RGBA, type Effect } from '@repo/paint';
import { drawRoundedRect } from './helpers';
import { quantizeZoom } from '../core/lod';

function getResolution(): number {
  return window.devicePixelRatio ?? 1;
}

/** Hard cap on a cached texture's pixel dimension (PixiJS clamps/fails above ~4096²). */
const MAX_CACHE_TEXTURE_PX = 4096;
/** Clamp on the stepped cache resolution so a deep zoom never demands an enormous texture. */
const MAX_CACHE_RESOLUTION = 4;

/**
 * Coarse, zoom-stepped texture resolution for a cached shadow leaf.
 *
 * `cacheAsTexture` bakes at the container's CURRENT size ignoring later scale,
 * so a 1×-baked shadow looks blurry once the user zooms in. We bake at a higher
 * resolution when zoomed in — but stepping the resolution to a coarse ladder
 * (and returning the SAME value across a whole zoom band) means we only
 * re-cache when the step actually changes, never continuously during a zoom
 * gesture.
 *
 * The stepping is the SHARED {@link quantizeZoom} from `core/lod.ts` (the single
 * zoom-quantization source of truth): a scale below 1× is already oversampled
 * by the texture so we floor at 1 step, and at-or-above 1× we use the ladder
 * band the scale falls into (1.4 → 1, 2.5 → 2, 5 → 4, …). Multiplies by the
 * device pixel ratio so the bake matches the physical pixel grid, and clamps to
 * {@link MAX_CACHE_RESOLUTION} so a deep zoom can't blow up texture memory.
 */
export function steppedCacheResolution(scale: number): number {
  const dpr = getResolution();
  // Invalid scale (0 / NaN / Infinity) bakes at the 1× step — a degenerate
  // viewport should never demand a giant or zero-resolution texture.
  if (!Number.isFinite(scale) || scale <= 0) return 1 * dpr;
  // Below 1× zoom the baked texture is already oversampled — bake at 1 step.
  // At-or-above 1×, the quantized band IS the step (constant within the band,
  // so no re-bake mid-zoom). Clamp to the cache-resolution cap.
  const band = quantizeZoom(scale);
  const step = band < 1 ? 1 : band;
  return Math.min(MAX_CACHE_RESOLUTION, step) * dpr;
}

/**
 * Does this node's shape qualify for `cacheAsTexture` shadow/blur caching?
 *
 * Two conditions, both required:
 *   1. LEAF shape — the node must NOT accept children. Frames and sections host
 *      live child NODES inside a child container; caching their container would
 *      bake those live children into a frozen texture. Read through the engine's
 *      `getParentingConfig` accessor (single source of truth) rather than
 *      sniffing renderer-shape internals.
 *   2. ≥1 VISIBLE effect — nothing to cache otherwise; a no-effect node renders
 *      live and frees any prior texture.
 */
export function shouldCacheShape(node: BaseNode, effects: Effect[]): boolean {
  if (getParentingConfig(node).acceptsChildren) return false;
  return effects.some((e) => e.visible);
}

/**
 * Would the padded, resolution-scaled cache texture stay within the GPU cap?
 *
 * The cached container spans the node's geometry box PLUS the effect padding on
 * every side (shadows reach outside the box). Multiplied by the bake resolution
 * this is the actual texture dimension PixiJS would allocate; above ~4096² the
 * allocation clamps or fails, so the caller falls back to the live filter.
 */
export function cacheBoundsWithinCap(node: BaseNode, resolution: number): boolean {
  const { width, height } = node.components.transform;
  const pad = getEffectPadding(node);
  const paddedW = (width + pad * 2) * resolution;
  const paddedH = (height + pad * 2) * resolution;
  return paddedW <= MAX_CACHE_TEXTURE_PX && paddedH <= MAX_CACHE_TEXTURE_PX;
}

function drawShadowShape(g: Graphics, node: BaseNode, color: RGBA): void {
  g.clear();
  const { width: w, height: h } = node.components.transform;

  switch (getGeometryConfig(node).primitive) {
    case 'ellipse': {
      const rx = w / 2;
      const ry = h / 2;
      g.ellipse(rx, ry, rx, ry);
      break;
    }
    case 'rect': {
      const cr = node.components.cornerRadius?.cornerRadius ?? 0;
      const cs = node.components.cornerSmoothing?.cornerSmoothing ?? 0;
      drawRoundedRect(g, 0, 0, w, h, cr, cs);
      break;
    }
    case 'polyline':
    case 'path':
    case 'none':
    default: {
      g.rect(0, 0, w, h);
      break;
    }
  }

  g.fill({ color: rgbaToPixi(color), alpha: color.a });
}

/** Cache key from visible effects + dimensions. */
export function computeCacheKey(effects: Effect[], w: number, h: number): string {
  let key = `${w},${h}`;
  for (const e of effects) {
    if (!e.visible) continue;
    const c = e.color;
    const colorKey = c ? `${c.r},${c.g},${c.b},${c.a}` : '';
    key += `|${e.type},${e.radius},${colorKey},${e.offset?.x ?? 0},${e.offset?.y ?? 0},${e.spread ?? 0}`;
  }
  return key;
}

interface CacheEntry {
  key: string;
  shadowContainers: Container[];
  blurFilters: Filter[];
  /** Whether `cacheAsTexture(true)` is currently active on this container. */
  cached: boolean;
  /** The resolution the texture was last baked at (matches a `steppedCacheResolution`). */
  cacheResolution: number;
}

// Per-container cache — WeakMap so entries are GC'd when container is destroyed.
const cache = new WeakMap<Container, CacheEntry>();

/**
 * Apply effects (drop shadow, inner shadow, blur) to a Pixi container.
 *
 * Shadows are solid-color silhouettes of the node's shape, blurred with
 * Pixi's Gaussian BlurFilter. Cached — only rebuilds when effects change.
 *
 * For LEAF shapes (no child container) with visible effects, the whole
 * container is additionally cached as a GPU texture via `cacheAsTexture` so the
 * expensive filter pass runs once instead of on every stage render. `scale` is
 * the current viewport zoom — it picks the bake resolution. Frames/sections are
 * NEVER cached (they host live children that would freeze into the texture).
 *
 * BLANK-CANVAS CRASH — why this caching is load-bearing, not just perf. A LIVE
 * `BlurFilter` collected during PixiJS's per-frame render deterministically
 * corrupts PixiJS 8.x's module-global batch pool (`Batcher.break` reads a null
 * `batch.textures`) and blanks the WHOLE canvas. Baking every effect filter to a
 * texture — the whole-container cache above, plus `syncShadowFallbackCache` for
 * the shadows that cache can't cover (frames, oversized leaves) — guarantees no
 * live filter is ever collected, which PREVENTS the crash at the source. A
 * residual TRANSIENT form can still surface from PixiJS's own filter
 * render-group teardown polluting that global pool; `CanvasEngine`'s
 * `recoverFromRenderCrash` flushes the pool as a stopgap (logged, not silent).
 * TODO(pixi-batch-pool): known upstream PixiJS v8 instability — masks + filters
 * (our case: clipped frames + drop shadows) crash `Batcher.break`. Tracking issue
 * https://github.com/pixijs/pixijs/issues/11239 (OPEN; cf. the dev-only re-pool
 * regression fixed by PR #11780, which postdates and isn't in 8.18.1). No released
 * fix as of pixi.js 8.18.1 (the latest) — when PixiJS ships the batcher-lifecycle
 * fix, upgrade and revisit both the per-effect baking here and the engine pool-flush.
 *
 * Returns `true` if the container is currently cached as a texture, so the
 * caller (`BaseShape`) knows whether a later content change must refresh it.
 */
export function applyEffects(
  container: Container,
  effects: Effect[],
  node: BaseNode,
  scale = 1,
): boolean {
  // Fast path: no effects at all
  if (effects.length === 0) {
    const prev = cache.get(container);
    if (prev && prev.key === '') return false; // already clean
    if (prev) teardown(container, prev);
    cache.set(container, emptyEntry());
    return false;
  }

  const { width, height } = node.components.transform;
  const key = computeCacheKey(effects, width, height);
  const prev = cache.get(container);
  if (prev && prev.key === key) {
    // Structure unchanged — but the viewport may have zoomed since the last
    // bake. Refresh the cache resolution if (and only if) the stepped value
    // changed; otherwise this is a no-op.
    refreshCacheResolution(container, node, effects, scale);
    return cache.get(container)?.cached ?? false;
  }

  // Teardown previous
  if (prev) teardown(container, prev);

  const visible = effects.filter((e) => e.visible);
  if (visible.length === 0) {
    cache.set(container, { ...emptyEntry(), key });
    return false;
  }

  const shadowContainers: Container[] = [];
  const blurFilters: Filter[] = [];

  for (const effect of visible) {
    switch (effect.type) {
      case 'dropShadow': {
        const sc = createShadowContainer(effect, node);
        // Insert shadow before the main graphics so it renders behind the shape
        const gfxIndex = findGraphicsIndex(container);
        container.addChildAt(sc, gfxIndex >= 0 ? gfxIndex : 0);
        shadowContainers.push(sc);
        break;
      }
      case 'innerShadow': {
        // Inner shadow: draw shadow shape, mask it to the shape bounds,
        // offset inward. Uses the shape as a mask so shadow only shows inside.
        const sc = new Container();
        sc.label = '__shadow';

        const sg = new Graphics();
        drawShadowShape(sg, node, effect.color ?? BLACK);
        sg.position.set(effect.offset?.x ?? 0, effect.offset?.y ?? 0);
        sg.alpha = 0.5;
        sc.addChild(sg);

        // Mask: the shadow is only visible inside the shape
        const maskG = new Graphics();
        drawShadowShape(maskG, node, WHITE);
        sc.addChild(maskG);
        sc.mask = maskG;

        if (effect.radius > 0) {
          const blur = createBlur(effect.radius, effect.offset);
          sc.filters = [blur];
          // BlurFilter caching is decided centrally by `syncShadowFallbackCache` (baked only
          // when the whole container isn't texture-cached).
        }

        // Inner shadows go on top of the shape (they overlay inside)
        container.addChild(sc);
        shadowContainers.push(sc);
        break;
      }
      case 'blur':
      case 'backgroundBlur': {
        const quality = Math.min(8, Math.max(2, Math.ceil(effect.radius / 4)));
        const blur = new BlurFilter({
          strength: effect.radius,
          quality,
          resolution: getResolution(),
        });
        blur.padding = effect.radius * 4;
        blurFilters.push(blur);
        break;
      }
    }
  }

  container.filters = blurFilters.length > 0 ? blurFilters : null;

  const entry: CacheEntry = {
    key,
    shadowContainers,
    blurFilters,
    cached: false,
    cacheResolution: 0,
  };
  cache.set(container, entry);

  // Texture-cache the whole shadowed leaf so the filter pass runs once.
  enableTextureCacheIfEligible(container, node, visible, scale, entry);

  return entry.cached;
}

/**
 * Refresh the cached texture's CONTENT after the leaf's geometry/effects were
 * rebuilt by `BaseShape.update`. Must be called AFTER the new graphics +
 * shadow structure are in place, else the displayed texture is stale.
 * No-op when the container isn't currently cached.
 */
export function refreshEffectCacheTexture(container: Container): void {
  const entry = cache.get(container);
  if (!entry?.cached) return;
  container.updateCacheTexture();
}

/** Is this container currently rendered through a cached texture? */
export function isEffectCacheActive(container: Container): boolean {
  return cache.get(container)?.cached ?? false;
}

function emptyEntry(): CacheEntry {
  return { key: '', shadowContainers: [], blurFilters: [], cached: false, cacheResolution: 0 };
}

/**
 * Keep filtered shadow children safe from the batcher crash whenever the whole-container
 * cache is NOT active.
 *
 * A shadow child (`createShadowContainer` / the inner-shadow branch) carries a live
 * `BlurFilter`. When the whole leaf container IS texture-cached, that filter is baked with
 * it. But when the container is NOT cached — a CONTAINER node (its live children must not
 * freeze into a texture) or a leaf whose padded texture exceeds the GPU cap (a large
 * shadowed image, especially zoomed in) — the live filter would be collected during
 * PixiJS's per-frame renderable pass and deterministically corrupt the batcher
 * (`Batcher.break` → null `batch.textures`), blanking the whole canvas. So bake each
 * filtered shadow child on its own exactly when the container cache is off, and drop that
 * per-child cache when the container cache takes over (so an in-cap leaf is never
 * nested/double-cached). Invariant: no shadow child ever has a live filter at collection.
 */
function syncShadowFallbackCache(shadowContainers: Container[], containerCached: boolean): void {
  for (const sc of shadowContainers) {
    const hasFilter = Array.isArray(sc.filters) ? sc.filters.length > 0 : !!sc.filters;
    if (!hasFilter) continue; // radius 0 → no live filter → no crash risk
    if (containerCached) {
      if (sc.isCachedAsTexture) sc.cacheAsTexture(false);
    } else if (!sc.isCachedAsTexture) {
      sc.cacheAsTexture(true);
    }
  }
}

/**
 * Texture-cache a leaf shape with visible effects when within the GPU cap, updating
 * `entry.cached` / `entry.cacheResolution` in place. Always reconciles the per-shadow
 * fallback (`syncShadowFallbackCache`) so no shadow child is left with a live filter when
 * the whole-container cache is declined (CONTAINER node, or oversized leaf).
 */
function enableTextureCacheIfEligible(
  container: Container,
  node: BaseNode,
  visibleEffects: Effect[],
  scale: number,
  entry: CacheEntry,
): void {
  const eligible = shouldCacheShape(node, visibleEffects);
  const resolution = eligible ? steppedCacheResolution(scale) : 0;
  const containerCache = eligible && cacheBoundsWithinCap(node, resolution);

  if (containerCache) {
    container.cacheAsTexture({ resolution, antialias: true });
    entry.cached = true;
    entry.cacheResolution = resolution;
  } else if (entry.cached) {
    // Was cached, now ineligible (e.g. zoomed past the cap) → back to a live container.
    container.cacheAsTexture(false);
    entry.cached = false;
    entry.cacheResolution = 0;
  }

  syncShadowFallbackCache(entry.shadowContainers, entry.cached);
}

/**
 * On a viewport zoom (structure unchanged) re-bake the texture at the new
 * stepped resolution ONLY when the step actually changed. A pan (same scale)
 * or a zoom within the same power-of-two band is a no-op. Also handles a node
 * crossing the texture-size cap as zoom changes (re-evaluates eligibility).
 */
function refreshCacheResolution(
  container: Container,
  node: BaseNode,
  effects: Effect[],
  scale: number,
): void {
  const entry = cache.get(container);
  if (!entry) return;

  const visible = effects.filter((e) => e.visible);
  if (!shouldCacheShape(node, visible)) {
    // Not eligible for the whole-container cache (a CONTAINER node, or no visible effects).
    if (entry.cached) {
      container.cacheAsTexture(false);
      entry.cached = false;
      entry.cacheResolution = 0;
    }
    // Keep each filtered shadow child individually baked (no live filter).
    syncShadowFallbackCache(entry.shadowContainers, entry.cached);
    return;
  }

  const resolution = steppedCacheResolution(scale);
  if (entry.cached && resolution === entry.cacheResolution) return; // same band → no-op

  enableTextureCacheIfEligible(container, node, visible, scale, entry);
}

function createShadowContainer(effect: Effect, node: BaseNode): Container {
  const sc = new Container();
  sc.label = '__shadow';
  const spread = effect.spread ?? 0;
  const { width, height } = node.components.transform;

  const sg = new Graphics();
  if (spread !== 0) {
    // Spread expands/shrinks the shadow shape relative to the original
    const spreadNode = {
      ...node,
      components: {
        ...node.components,
        transform: {
          ...node.components.transform,
          width: width + spread * 2,
          height: height + spread * 2,
        },
      },
    } as BaseNode;
    drawShadowShape(sg, spreadNode, effect.color ?? BLACK);
    sg.position.set((effect.offset?.x ?? 0) - spread, (effect.offset?.y ?? 0) - spread);
  } else {
    drawShadowShape(sg, node, effect.color ?? BLACK);
    sg.position.set(effect.offset?.x ?? 0, effect.offset?.y ?? 0);
  }
  sc.addChild(sg);

  if (effect.radius > 0) {
    const blur = createBlur(effect.radius, effect.offset, spread);
    sc.filters = [blur];
    // Whether this BlurFilter is baked to a texture (so it never runs live → no batcher
    // crash) is decided centrally by `syncShadowFallbackCache`: baked individually only when
    // the whole container isn't texture-cached (a CONTAINER node, or an oversized leaf).
  }

  return sc;
}

function createBlur(radius: number, offset?: { x: number; y: number }, spread = 0): BlurFilter {
  const quality = Math.min(8, Math.max(2, Math.ceil(radius / 4)));
  const blur = new BlurFilter({
    strength: radius,
    quality,
    resolution: getResolution(),
  });
  const offsetMax = Math.max(
    Math.abs(offset?.x ?? 0),
    Math.abs(offset?.y ?? 0),
  );
  blur.padding = radius * 4 + offsetMax + Math.abs(spread);
  return blur;
}

/** Find index of the first Graphics child (the main shape). */
function findGraphicsIndex(container: Container): number {
  for (let i = 0; i < container.children.length; i++) {
    const child = container.children[i];
    if (child instanceof Graphics && child.label !== '__shadow') {
      return i;
    }
  }
  return -1;
}

function teardown(container: Container, prev: CacheEntry): void {
  // Disable the texture cache FIRST so the container returns to live rendering
  // and the baked texture is freed before we mutate its children.
  if (prev.cached) {
    container.cacheAsTexture(false);
  }
  for (const sc of prev.shadowContainers) {
    container.removeChild(sc);
    sc.destroy({ children: true });
  }
  for (const f of prev.blurFilters) {
    f.destroy();
  }
  container.filters = null;
}
