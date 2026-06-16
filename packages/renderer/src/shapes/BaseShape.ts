import { Container, Graphics } from 'pixi.js';
import type { BaseNode, NodeComponents } from '@repo/engine/nodes';
import type { EngineContext } from '../core/EnginePlugin';
import { applyTransform, drawFills, drawStrokes, type PatternFillOptions } from './helpers';
import { applyEffects, refreshEffectCacheTexture, isEffectCacheActive, teardownEffectCache } from './applyEffects';
import { GradientPatternCache } from '../rendering/GradientPatternCache';
import { ImageTextureCache } from '../traits/ImageTextureCache';

const sharedPatternCache = new GradientPatternCache();
const sharedImageCache = new ImageTextureCache();

/** Clear the shared gradient pattern + image texture caches. Call on engine destroy. */
export function clearPatternCache(): void {
  sharedPatternCache.clear();
  sharedImageCache.clear();
}

/**
 * Component keys that do NOT, on their own, require a geometry
 * re-tessellation:
 *   - `transform` is handled specially (pure move/rotate skips geometry; a
 *     resize is detected via the width/height comparison),
 *   - `appearance` is opacity / visibility / blend mode — re-applied by
 *     `applyTransform`, not a redraw,
 *   - `effects` has its own dedicated rebuild phase.
 * EVERY OTHER component key (fills, strokes, cornerRadius, cornerSmoothing,
 * points, path, text, image, arrowheads, children/clip, …) forces a redraw.
 * Using a deny-list rather than an allow-list keeps the skip safe-by-default:
 * a newly-added visual component can never silently skip its rebuild.
 */
const NON_GEOMETRY_KEYS: ReadonlySet<keyof NodeComponents> = new Set([
  'transform',
  'appearance',
  'effects',
]);

interface SizeWH {
  readonly width: number;
  readonly height: number;
}

export interface ShapeUpdateDecision {
  /** Re-apply the container transform (position / rotation / opacity / visibility). */
  readonly transform: boolean;
  /** Re-tessellate the vector body (`redraw` → drawFills/drawStrokes). */
  readonly geometry: boolean;
  /** Rebuild filter-backed effects (drop/inner shadow silhouette, blur). */
  readonly effects: boolean;
}

/**
 * Pure decision: given the precise set of component keys that changed
 * (`undefined` = full update — the node was structurally added/recreated or
 * the caller has no precise info), plus the node's previous and next
 * transform width/height, decide which of the three update phases must run.
 *
 * The headline optimization: a pure move/rotate touches only `'transform'`
 * with UNCHANGED width/height → `geometry: false`, `effects: false`. The
 * container is translated/rotated but the tessellated body and the effect
 * filters are reused as-is. A resize touches `'transform'` AND changes w/h →
 * geometry + effects rebuild (the silhouette depends on size). This works
 * identically for committed graph changes and for presence overrides, because
 * during a drag the effective node's w/h is constant and during a resize it
 * changes every frame.
 */
export function decideShapeUpdate(
  touched: ReadonlySet<keyof NodeComponents> | undefined,
  prevWH: SizeWH,
  nextWH: SizeWH,
): ShapeUpdateDecision {
  if (touched === undefined) {
    return { transform: true, geometry: true, effects: true };
  }

  const sizeChanged = prevWH.width !== nextWH.width || prevWH.height !== nextWH.height;
  const transformTouched = touched.has('transform');

  const transform = transformTouched || touched.has('appearance');

  // Any touched key outside the non-geometry set forces a redraw (fills,
  // strokes, corner radius/smoothing, points, path, text, image, arrowheads,
  // children/clip, …). A resize (transform touched AND size actually changed)
  // also re-tessellates; a pure move/rotate (transform touched, size
  // unchanged) does not.
  let geometry = transformTouched && sizeChanged;
  if (!geometry) {
    for (const key of touched) {
      if (!NON_GEOMETRY_KEYS.has(key)) {
        geometry = true;
        break;
      }
    }
  }

  const effects = touched.has('effects') || (transformTouched && sizeChanged);

  return { transform, geometry, effects };
}

export abstract class BaseShape {
  readonly container: Container;
  protected graphics: Graphics;
  protected node: BaseNode;
  protected context: EngineContext;

  constructor(node: BaseNode, context: EngineContext) {
    this.node = node;
    this.context = context;
    this.container = new Container();
    this.graphics = new Graphics();
    this.container.addChild(this.graphics);
  }

  init(): void {
    applyTransform(this.container, this.node);
    this.onCreate();
    this.applyNodeEffects();
  }

  /**
   * Reconcile this shape to `node`. `touched` is the precise set of component
   * keys that changed since the last update (from the engine's
   * `getRecentTouchedComponents()` for committed changes, or a kind-derived set
   * for presence overrides). When `undefined`, a full update runs (structural
   * add / recreate). The decision of which phases run is delegated to the pure
   * `decideShapeUpdate` so the skip logic is unit-testable without GL.
   */
  update(node: BaseNode, touched?: ReadonlySet<keyof NodeComponents>): void {
    const prev = this.node.components.transform;
    const prevWH = { width: prev.width, height: prev.height };
    this.node = node;
    const next = this.node.components.transform;
    const decision = decideShapeUpdate(touched, prevWH, { width: next.width, height: next.height });

    const wasCached = isEffectCacheActive(this.container);

    if (decision.transform) applyTransform(this.container, this.node);
    if (decision.geometry) this.onUpdate(decision);
    if (decision.effects) this.applyNodeEffects();

    // Refresh the cached shadow/blur texture when the CONTENT changed but the
    // effects phase didn't already rebuild it. A `{fills}`-only edit sets
    // `geometry=true`, `effects=false` — `applyNodeEffects` never ran, yet the
    // baked texture now shows stale fills. Gate on `geometry || effects` (not
    // just effects) so any content change refreshes. Skip when `effects` ran
    // and re-cached/rebuilt already (that path bakes fresh), and skip a pure
    // move (geometry=false, effects=false → texture translates for free).
    if (decision.geometry && !decision.effects && wasCached) {
      refreshEffectCacheTexture(this.container, this.node, this.context.app?.renderer);
    }
  }

  /**
   * `true` when this shape's viewport-scale dependence is served by a cheap
   * cache-texture re-bake (cached shadow/blur leaf) rather than a full geometry
   * redraw. `NodeSyncRenderer` uses this to route the shape to the lightweight
   * `refreshCacheForViewport()` path on zoom instead of a full `update`.
   * Shapes that genuinely redraw on zoom (e.g. `SliceShape`) return `false`.
   */
  refreshesCacheOnViewport(): boolean {
    return isEffectCacheActive(this.container);
  }

  /**
   * Lightweight viewport-zoom hook for a leaf shape whose shadow/blur is cached
   * as a texture. Re-bakes the texture at the new zoom-stepped resolution ONLY
   * when the step changed — no geometry redraw, no filter pass otherwise. Called
   * by `NodeSyncRenderer` on viewport changes for shapes that report
   * `refreshesCacheOnViewport()`. No-op when the shape isn't cached.
   */
  refreshCacheForViewport(): void {
    if (!isEffectCacheActive(this.container)) return;
    this.applyNodeEffects();
  }

  destroy(): void {
    try {
      // Free the baked effect RenderTexture BEFORE the container teardown —
      // `container.destroy({ children: true })` destroys the cache Sprite but
      // not its texture, which would leak GPU memory on every node delete.
      teardownEffectCache(this.container);
    } catch {
      // Best-effort — display objects may already be partially destroyed.
    }
    try {
      this.onDestroy();
    } catch {
      // Subclass destroy may throw if display objects were already destroyed.
    }
    try {
      this.container.destroy({ children: true });
    } catch {
      // Swallow — container may already be partially destroyed.
    }
  }

  /**
   * Subclasses return `true` if their rendering depends on `viewport.scale` —
   * e.g. screen-stable outlines that must redraw when the user zooms. The base
   * returns `true` whenever this shape's shadow/blur is currently baked to a
   * texture: the bake renders at the bake-time size, so the texture must be
   * re-baked at a higher resolution when the user zooms in, else the shadow
   * looks blurry. The re-bake itself only fires on a zoom-STEP change (see
   * `applyEffects`' stepped resolution) — a pan or in-band zoom is a no-op.
   * Subclasses that override should `|| super.isViewportScaleDependent()`.
   */
  isViewportScaleDependent(): boolean {
    return isEffectCacheActive(this.container);
  }

  protected onCreate(): void { this.redraw(); }
  /**
   * Geometry rebuild hook. Only invoked when `decideShapeUpdate` flags
   * `geometry` (or on `init` via `onCreate`). `_decision` is forwarded for
   * subclasses (e.g. FrameShape) that want to gate their auxiliary work; the
   * base shape only needs to redraw.
   */
  protected onUpdate(_decision?: ShapeUpdateDecision): void { this.redraw(); }
  protected onDestroy(): void {}

  protected redraw(): void {
    this.graphics.clear();
    this.drawFills();
    this.drawStrokes();
  }

  protected getPatternOpts(): PatternFillOptions {
    const { width, height } = this.node.components.transform;
    const getImage = this.context.state.getImage;
    return {
      patternCache: sharedPatternCache,
      width,
      height,
      flattenToSolid: this.context.lodFlags.solidFills,
      // Only wire the image seam when the host exposes a registry — otherwise
      // image fills fall back to the placeholder (helpers.ts).
      image: getImage
        ? {
            cache: sharedImageCache,
            getImage: (hash) => getImage.call(this.context.state, hash),
            requestRender: this.context.requestRender,
          }
        : undefined,
    };
  }

  protected drawFills(): void {
    const fills = this.node.components.fills?.fills ?? [];
    drawFills(this.graphics, fills, (g) => this.drawShape(g), this.getPatternOpts());
  }

  protected drawStrokes(): void {
    const strokes = this.node.components.strokes?.strokes ?? [];
    drawStrokes(this.graphics, strokes, (g, inset) => this.drawShape(g, inset), this.getPatternOpts());
  }

  protected abstract drawShape(g: Graphics, inset?: number): void;

  private applyNodeEffects(): void {
    const all = this.node.components.effects?.effects ?? [];
    // LOD: when zoomed far out, shadow silhouettes contribute almost nothing
    // visually but cost a Gaussian-blur filter pass each. Drop the shadow-type
    // effects (dropShadow / innerShadow) below the threshold; keep blur effects
    // (they change the shape's own appearance materially). When shadows are on
    // (normal zoom) this is the full list, so appearance is unchanged.
    const effects = this.context.lodFlags.showShadows
      ? all
      : all.filter((e) => e.type !== 'dropShadow' && e.type !== 'innerShadow');
    const scale = this.context.state.getViewport().scale;
    applyEffects(this.container, effects, this.node, scale, this.context.app?.renderer);
  }
}
