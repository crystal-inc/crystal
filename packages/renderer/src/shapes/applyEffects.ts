import { BlurFilter, Container, Graphics, Rectangle, Sprite, type Filter, type Renderer } from 'pixi.js';
import { getGeometryConfig, getParentingConfig, hasComponent, type BaseNode } from '@repo/engine/nodes';
import { getEffectPadding } from '@repo/engine/geometry';
import { rgbaToPixi, BLACK, WHITE, type RGBA, type Effect } from '@repo/paint';
import { drawRoundedRect } from './helpers';

function getResolution(): number {
  return window.devicePixelRatio ?? 1;
}

// Effect-texture caching strategy. The expensive filter pass (shadow/blur) is
// baked ONCE to a plain `Sprite` (via `renderer.generateTexture`) instead of
// PixiJS's `cacheAsTexture`. Why not `cacheAsTexture`: it turns the container
// into a render group, and a render group nested inside a `mask`'d container —
// which is exactly how frames clip content (`traits/ClipRegion`) — mis-renders
// in PixiJS 8.18.1 (the soft effect bakes as a hard opaque rectangle: the
// "white box" behind an imported FAB, washed-out blurred backgrounds). A plain
// Sprite has no render group and no live filter, so it clips correctly under
// the mask AND renders cheaply, while `generateTexture` (transparent clear by
// default, explicit padded `frame`) keeps the blur soft. Set to false to fall
// back to fully-live effects (no cache).
const EFFECT_CACHE_ENABLED = true;

/** Figma's blur radius over-diffuses through PixiJS's BlurFilter strength (the
 * gradient wash washes out); this factor matches Figma's softness. Used for the
 * filter strength AND the bake padding so frames stay as tight as possible. */
const FIGMA_BLUR_TO_PIXI = 0.32;

/** Hard cap on a cached texture's pixel dimension (PixiJS clamps/fails above ~4096²). */
const MAX_CACHE_TEXTURE_PX = 4096;
/** Upper bound on the zoom-stepped resolution multiplier. The real limiter is the
 * 4096px texture cap (clamped per element by its padded size), so this just stops
 * a tiny element from demanding an absurd resolution at extreme zoom. */
const MAX_CACHE_RESOLUTION = 16;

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
 * The stepping is the next power-of-2 of the zoom: a scale below 1× is already
 * oversampled by the texture so we floor at 1 step, and at-or-above 1× we use
 * the band the scale falls into (1.4 → 2, 2.5 → 4, 5 → 8, …). Multiplies by the
 * device pixel ratio so the bake matches the physical pixel grid, and clamps to
 * {@link MAX_CACHE_RESOLUTION} so a deep zoom can't blow up texture memory.
 */
export function steppedCacheResolution(scale: number): number {
  const dpr = getResolution();
  // Invalid scale (0 / NaN / Infinity) bakes at the 1× step — a degenerate
  // viewport should never demand a giant or zero-resolution texture.
  if (!Number.isFinite(scale) || scale <= 0) return 1 * dpr;
  // Power-of-2 step so the bake only re-runs at band crossings (never
  // continuously during a zoom gesture), but tracks the zoom up far enough to
  // stay ~1:1 with the screen — a small element zoomed in must bake sharp, not
  // a 4×-capped texture upscaled (visible pixels). The padded-texture pixel cap
  // (applied by the caller) is the real limiter; this just bounds the multiplier.
  const step = scale < 1 ? 1 : Math.pow(2, Math.ceil(Math.log2(scale)));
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
  // Image leaves are driven by the async `ImageLoader` trait, which owns the
  // container's children (sprite/mask) and their `visible` state. Baking that
  // container to a Sprite fights the loader (the photo arrives after the bake,
  // and the loader keeps re-showing live children over the baked sprite), so the
  // image renders blank/stale. Render images live; non-image effect leaves bake.
  if (hasComponent(node, 'image')) return false;
  // A text leaf with a LAYER BLUR renders live: its glyphs live in sibling
  // display objects (not the main Graphics), so the blur must sit on the
  // container root — which `generateTexture` does not apply, so a bake would
  // come out unblurred. Text with only shadows still bakes (shadow children
  // are bake-capturable).
  if (
    hasComponent(node, 'text') &&
    effects.some((e) => e.visible && (e.type === 'blur' || e.type === 'backgroundBlur'))
  ) {
    return false;
  }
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
  /** Whether the effect is currently displayed through the baked `sprite`. */
  cached: boolean;
  /** The presentation Sprite holding the baked effect texture (null = live). */
  sprite: Sprite | null;
  /** Padding (px) baked around the shape so the soft filter spread isn't clipped. */
  bakePad: number;
  /** Zoom-band KEY: the `steppedCacheResolution` value of the last bake. Compared
   * against the current stepped value to decide whether a zoom crossed a band. */
  cacheResolution: number;
  /** ACTUAL resolution the texture was baked at — `cacheResolution` clamped so the
   * padded frame stays under {@link MAX_CACHE_TEXTURE_PX}. Content re-bakes
   * (`refreshEffectCacheTexture`) MUST use this, not the band key, or a large
   * element re-bakes over the GPU cap. */
  bakeResolution: number;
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
  renderer?: Renderer,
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
    refreshCacheResolution(container, node, effects, scale, renderer);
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
        // Strength is in LOCAL (world) pixels: the blur is BAKED into the leaf's
        // effect sprite (bakeSourceToSprite), which then scales uniformly with
        // the viewport — consistent softness at every zoom for free, and zero
        // per-frame filter cost. The filter's render resolution is synced to the
        // bake resolution at bake time; the dpr here is just the live fallback
        // (tests / no renderer available).
        const strength = effect.radius * FIGMA_BLUR_TO_PIXI;
        const quality = Math.min(8, Math.max(2, Math.ceil(effect.radius / 4)));
        const blur = new BlurFilter({
          strength,
          quality,
          resolution: getResolution(),
        });
        blur.padding = strength * 4;
        blurFilters.push(blur);
        break;
      }
    }
  }

  // Attach the layer blur where this node's content actually lives — the shape
  // graphics for vector leaves (bake-capturable), the container for text /
  // image / frames (live; their content is in sibling display objects). See
  // `applyBlurToSource`.
  applyBlurToSource(container, blurFilters, node);

  const entry: CacheEntry = {
    key,
    shadowContainers,
    blurFilters,
    cached: false,
    sprite: null,
    bakePad: 0,
    cacheResolution: 0,
    bakeResolution: 0,
  };
  cache.set(container, entry);

  // Bake the whole shadowed/blurred leaf to a flat Sprite so the filter pass
  // runs once (and clips correctly under a frame's mask — see EFFECT_CACHE note).
  enableTextureCacheIfEligible(container, node, visible, scale, entry, renderer);

  return entry.cached;
}

/**
 * Refresh the cached texture's CONTENT after the leaf's geometry/effects were
 * rebuilt by `BaseShape.update`. Must be called AFTER the new graphics +
 * shadow structure are in place, else the displayed texture is stale.
 * No-op when the container isn't currently cached.
 */
export function refreshEffectCacheTexture(
  container: Container,
  node: BaseNode,
  renderer?: Renderer,
): void {
  const entry = cache.get(container);
  if (!entry?.cached || !entry.sprite || !renderer) return;
  // `bakeResolution` (clamped to the texture cap), NOT `cacheResolution` (the
  // unclamped band key) — a large element refreshed at the band key would
  // allocate a texture over MAX_CACHE_TEXTURE_PX.
  bakeSourceToSprite(container, node, entry.bakePad, entry.bakeResolution, entry, renderer);
}

/** Is this container currently rendered through a cached texture? */
export function isEffectCacheActive(container: Container): boolean {
  return cache.get(container)?.cached ?? false;
}

/**
 * Release every effect resource held for this container — the baked
 * `RenderTexture` above all. MUST be called when the shape is destroyed:
 * `container.destroy({ children: true })` destroys the `__effectCache` Sprite
 * but NOT its texture (PixiJS only destroys textures with `texture: true`,
 * which we can't pass globally — it would also destroy SHARED textures like
 * image assets), so without this call every deleted effect leaf leaks a
 * GPU texture.
 */
export function teardownEffectCache(container: Container): void {
  const entry = cache.get(container);
  if (!entry) return;
  teardown(container, entry);
  cache.delete(container);
}

function emptyEntry(): CacheEntry {
  return { key: '', shadowContainers: [], blurFilters: [], cached: false, sprite: null, bakePad: 0, cacheResolution: 0, bakeResolution: 0 };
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
    if (!EFFECT_CACHE_ENABLED) {
      // Perf revert: keep the shadow child's filter LIVE (no texture bake).
      if (sc.isCachedAsTexture) sc.cacheAsTexture(false);
      continue;
    }
    if (containerCached) {
      if (sc.isCachedAsTexture) sc.cacheAsTexture(false);
    } else if (!sc.isCachedAsTexture) {
      sc.cacheAsTexture(true);
    }
  }
}

/** Padding (px) to bake around the shape so the soft filter spread isn't clipped to a rect. */
function effectBakePadding(effects: Effect[]): number {
  let pad = 0;
  for (const e of effects) {
    if (!e.visible) continue;
    const off = Math.max(Math.abs(e.offset?.x ?? 0), Math.abs(e.offset?.y ?? 0));
    // Layer blur strength is the radius scaled by FIGMA_BLUR_TO_PIXI (see the
    // blur case); pad against the EFFECTIVE radius so the bake frame stays as
    // tight as possible — a looser frame eats into the 4096px texture cap and
    // lowers the achievable bake resolution.
    const isLayerBlur = e.type === 'blur' || e.type === 'backgroundBlur';
    const radius = isLayerBlur ? e.radius * FIGMA_BLUR_TO_PIXI : e.radius;
    // Mirror the filters' padding (strength * 4) so the bake captures the full
    // Gaussian spread.
    pad = Math.max(pad, radius * 4 + off + Math.abs(e.spread ?? 0));
  }
  return Math.ceil(pad);
}

/**
 * Show/hide the live effect SOURCE (every child except the baked sprite) and
 * toggle the container-level blur filter with it. Hidden → the container renders
 * only the pre-baked sprite (no live filter: no double blur, no render-group vs.
 * mask conflict). Shown (during a bake) → the filter is on so `generateTexture`
 * captures it.
 *
 */
function setSourceVisible(container: Container, entry: CacheEntry, visible: boolean): void {
  for (const child of container.children) {
    if (child === entry.sprite) continue;
    child.visible = visible;
  }
  // On bake-eligible (vector leaf) shapes the layer blur lives on the shape
  // graphics (a child), so it's hidden/shown with that child by `visible`
  // above — nothing to toggle on the container.
}

/** The shape's main (non-shadow) Graphics child — the layer-blur target, or null. */
function mainGraphics(container: Container): Graphics | null {
  const idx = findGraphicsIndex(container);
  return idx >= 0 ? (container.children[idx] as Graphics) : null;
}

/**
 * Does this node's visible CONTENT live in its main Graphics child? Vector
 * leaves (rect / ellipse / path / line / …) tessellate into the graphics; text
 * glyphs (BitmapText runs), image photos (Loader Sprite), and container
 * children live in SIBLING display objects, so a blur on the graphics alone
 * would miss them entirely.
 */
function contentIsMainGraphics(node: BaseNode): boolean {
  return (
    !getParentingConfig(node).acceptsChildren &&
    !hasComponent(node, 'text') &&
    !hasComponent(node, 'image')
  );
}

/**
 * Apply (or clear) the layer-blur filter. Two placements:
 *   - Vector leaf (content in the main Graphics) → on the GRAPHICS child.
 *     `generateTexture` does NOT apply a filter that lives on the bake ROOT, so
 *     a container-level blur would bake unblurred; on a child it composites and
 *     is captured by the bake, exactly like a drop shadow.
 *   - Text / image / container (content in sibling display objects) → on the
 *     CONTAINER, live, so the whole content blurs. These shapes never take the
 *     leaf bake (`shouldCacheShape` excludes them), so the root placement is
 *     never asked to survive a `generateTexture`.
 */
function applyBlurToSource(container: Container, blurFilters: Filter[], node: BaseNode): void {
  const gfx = mainGraphics(container);
  if (contentIsMainGraphics(node)) {
    container.filters = null;
    if (gfx) gfx.filters = blurFilters.length > 0 ? blurFilters : null;
  } else {
    if (gfx) gfx.filters = null;
    container.filters = blurFilters.length > 0 ? blurFilters : null;
  }
}

/**
 * Bake the container's live effect source (shape + shadows + filters) to a flat
 * Sprite. `generateTexture` renders the target in isolation (no parent mask),
 * transparent clear by default, sized to an explicit padded `frame` so the soft
 * filter spread is preserved. The resulting Sprite carries no render group and
 * no live filter, so it clips correctly under a frame's mask and renders cheaply.
 */
function bakeSourceToSprite(
  container: Container,
  node: BaseNode,
  pad: number,
  resolution: number,
  entry: CacheEntry,
  renderer: Renderer,
): void {
  const { width: w, height: h } = node.components.transform;
  if (entry.sprite) entry.sprite.visible = false;
  setSourceVisible(container, entry, true);

  // Render every baked BlurFilter (shadow children AND the layer blur on the
  // shape graphics) at the BAKE resolution, not the default device-pixel-ratio.
  // Otherwise a small element's blur is computed at ~2× and then upscaled into
  // the high-res bake texture → visible blocks/pixels when zoomed in. The blur
  // quality must match the texture it lands in.
  const filterHosts: Container[] = [...entry.shadowContainers];
  const gfx = mainGraphics(container);
  if (gfx) filterHosts.push(gfx);
  for (const host of filterHosts) {
    const filters = Array.isArray(host.filters) ? host.filters : host.filters ? [host.filters] : [];
    for (const f of filters) (f as { resolution: number }).resolution = resolution;
  }

  const frame = new Rectangle(-pad, -pad, Math.ceil(w + pad * 2), Math.ceil(h + pad * 2));
  const texture = renderer.generateTexture({ target: container, resolution, antialias: true, frame });

  if (!entry.sprite) {
    entry.sprite = new Sprite(texture);
    entry.sprite.label = '__effectCache';
    container.addChild(entry.sprite);
  } else {
    const old = entry.sprite.texture;
    entry.sprite.texture = texture;
    if (old && old !== texture) old.destroy(true);
  }
  entry.sprite.position.set(-pad, -pad);
  entry.sprite.visible = true;

  setSourceVisible(container, entry, false);
}

/** Remove the baked sprite (+ its texture) and restore live rendering of the source. */
function teardownSprite(container: Container, entry: CacheEntry): void {
  if (entry.sprite) {
    const tex = entry.sprite.texture;
    container.removeChild(entry.sprite);
    entry.sprite.destroy();
    tex?.destroy(true);
    entry.sprite = null;
  }
  setSourceVisible(container, entry, true);
}

/**
 * Bake a leaf shape's effect to a flat Sprite when eligible + within the GPU cap;
 * otherwise render live. Always reconciles the per-shadow fallback so no shadow
 * child is left with a live filter when the leaf isn't baked (oversized, or a
 * CONTAINER node).
 */
function enableTextureCacheIfEligible(
  container: Container,
  node: BaseNode,
  visibleEffects: Effect[],
  scale: number,
  entry: CacheEntry,
  renderer?: Renderer,
): void {
  const pad = effectBakePadding(visibleEffects);
  const stepped = steppedCacheResolution(scale);
  const eligible = EFFECT_CACHE_ENABLED && !!renderer && shouldCacheShape(node, visibleEffects);

  if (eligible && renderer) {
    // CLAMP the bake resolution so the padded texture never exceeds the GPU
    // cap (a large element just bakes a touch softer rather than falling back
    // to a crash-prone live filter). `stepped` is the zoom band (kept as the
    // re-bake key); the clamp is constant within a band, so no thrash.
    const { width, height } = node.components.transform;
    const frameLogical = Math.max(width + pad * 2, height + pad * 2, 1);
    const resolution = Math.max(1, Math.min(stepped, MAX_CACHE_TEXTURE_PX / frameLogical));
    entry.bakePad = pad;
    bakeSourceToSprite(container, node, pad, resolution, entry, renderer);
    entry.cached = true;
    entry.cacheResolution = stepped;
    entry.bakeResolution = resolution;
  } else if (entry.cached) {
    // Was baked, now ineligible (renderer gone, node no longer qualifies) → live again.
    teardownSprite(container, entry);
    entry.cached = false;
    entry.cacheResolution = 0;
    entry.bakeResolution = 0;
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
  renderer?: Renderer,
): void {
  const entry = cache.get(container);
  if (!entry) return;

  const visible = effects.filter((e) => e.visible);
  if (!shouldCacheShape(node, visible)) {
    // Not eligible for the leaf bake (a CONTAINER node, or no visible effects).
    if (entry.cached) {
      teardownSprite(container, entry);
      entry.cached = false;
      entry.cacheResolution = 0;
      entry.bakeResolution = 0;
    }
    // Keep each filtered shadow child individually baked (no live filter).
    syncShadowFallbackCache(entry.shadowContainers, entry.cached);
    return;
  }

  const resolution = steppedCacheResolution(scale);
  if (entry.cached && resolution === entry.cacheResolution) return; // same band → no-op

  enableTextureCacheIfEligible(container, node, visible, scale, entry, renderer);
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
  // Remove the baked sprite (+ texture) FIRST so the container returns to live
  // rendering before we mutate its children.
  if (prev.sprite) {
    const tex = prev.sprite.texture;
    container.removeChild(prev.sprite);
    prev.sprite.destroy();
    tex?.destroy(true);
    prev.sprite = null;
  }
  for (const sc of prev.shadowContainers) {
    if (sc.isCachedAsTexture) sc.cacheAsTexture(false);
    container.removeChild(sc);
    sc.destroy({ children: true });
  }
  const gfx = mainGraphics(container);
  if (gfx) gfx.filters = null;
  for (const f of prev.blurFilters) {
    f.destroy();
  }
  container.filters = null;
}
