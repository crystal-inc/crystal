// packages/renderer/src/rendering/InspirationRailRenderer.ts
import { Container, Sprite, type Texture } from 'pixi.js';
import { getNodeWorldBounds } from '@repo/engine/geometry';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';
import { loadThumbnailTexture } from './helpers/loadThumbnailTexture';

/**
 * Marker key written by the AI agent producer (`@repo/ai`) to describe an
 * "inspiration rail": a vertical strip of layout-variant thumbnails drawn ON
 * the canvas (world-space) to the RIGHT of a main frame. The renderer is
 * producer-agnostic — it only knows this key + the payload shape it parses
 * below, and never imports `@repo/ai`.
 *
 * Full key: `ai/inspiration/rail`. A `null` value clears (tears down) the rail.
 */
const INSPIRATION_KEY_PATTERN = 'ai/inspiration/*';
const RAIL_KEY_SUFFIX = 'ai/inspiration/rail';

/** Default world-units gap between main frame and rail + between thumbnails. */
const DEFAULT_GAP = 48;
/** Default thumbnail width as a fraction of the main frame's width. */
const DEFAULT_WIDTH_RATIO = 0.22;
/** Cap on a thumbnail's world-space width so the rail stays sane on huge frames. */
const MAX_THUMB_WIDTH = 320;

interface RailItem {
  layoutId: string;
  image: string;
}

interface RailMarker {
  mainFrameId: string;
  current: string;
  items: RailItem[];
  gap: number;
  widthRatio: number;
}

/** World-space rect of one drawn thumbnail, exposed for the click handler. */
export interface RailRect {
  layoutId: string;
  world: { x: number; y: number; width: number; height: number };
}

/** Cached sprite + its identity key so an unchanged marker doesn't rebuild textures. */
interface CachedSprite {
  key: string;
  sprite: Sprite;
}

function isRailItem(v: unknown): v is RailItem {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return typeof o.layoutId === 'string' && typeof o.image === 'string';
}

function coerceNumber(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/**
 * Parse an opaque keyed-presence value into a `RailMarker`, or `null` if
 * malformed. `mainFrameId` and `current` must be strings; `items` must be an
 * array of `{ layoutId: string, image: string }`. `gap` / `widthRatio` are
 * coerced to numbers with defaults. A `null` return means "ignore this push,
 * keep the live rail" — the subscriber tears the rail down only on an explicit
 * `null` value, mirroring the GeneratingOverlayRenderer precedent.
 */
export function parseRailMarker(v: unknown): RailMarker | null {
  if (typeof v !== 'object' || v === null) return null;
  const m = v as Record<string, unknown>;
  if (typeof m.mainFrameId !== 'string') return null;
  if (typeof m.current !== 'string') return null;
  if (!Array.isArray(m.items)) return null;
  if (!m.items.every(isRailItem)) return null;
  return {
    mainFrameId: m.mainFrameId,
    current: m.current,
    items: m.items.map((it) => ({ layoutId: it.layoutId, image: it.image })),
    gap: coerceNumber(m.gap, DEFAULT_GAP),
    widthRatio: coerceNumber(m.widthRatio, DEFAULT_WIDTH_RATIO),
  };
}

/**
 * Draws the AI "inspiration rail" — thumbnail images of layout-variants laid
 * out in a vertical stack to the RIGHT of a main frame, in WORLD space so they
 * pan/zoom with the canvas content.
 *
 * Lives on the CONTENT layer (already viewport-transformed by ViewportManager),
 * so sprites are positioned in raw world units — NO viewport pre-multiply. This
 * is the key difference from GeneratingOverlayRenderer (which draws screen-space
 * on the UI layer).
 *
 * Drawing is dirty-gated via `shouldUpdate(dirty)` + `update(dirty)` (no `tick`
 * — the rail is static, repositioned only when the marker or its main frame
 * changes). `getRailRects()` exposes the current thumbnail world-rects for the
 * (next-task) click handler to hit-test via `ctx.getPlugin('inspirationRail')`.
 */
export class InspirationRailRenderer extends BaseRenderer {
  readonly name = 'inspirationRail';
  /** Root world-space container holding the thumbnail sprites. */
  private root: Container | null = null;
  /** The live marker, or null when no rail is shown. */
  private marker: RailMarker | null = null;
  /** Cached sprites keyed by `layoutId|image`, in draw order. */
  private sprites: CachedSprite[] = [];
  /** World-space rects of the currently drawn thumbnails. */
  private rects: RailRect[] = [];
  /** Fully-loaded textures keyed by image data URL (only loaded ones are drawn). */
  private textures = new Map<string, Texture>();
  /** Image data URLs whose async load is in flight (dedupe + avoid re-loading). */
  private loading = new Set<string>();
  private offKeyed: (() => void) | null = null;

  init(context: EngineContext): void {
    super.init(context);
    this.root = new Container();
    this.root.interactive = false;
    context.layers.content.addChild(this.root);

    this.offKeyed = context.presence.subscribeKeyed(
      INSPIRATION_KEY_PATTERN,
      (_userId, key, value) => {
        if (!key.endsWith(RAIL_KEY_SUFFIX)) return;
        if (value == null) {
          // Explicit clear — tear the rail down.
          this.marker = null;
        } else {
          const parsed = parseRailMarker(value);
          if (!parsed) return; // malformed → ignore, keep the live rail
          this.marker = parsed;
        }
        context.requestRender();
      },
    );
  }

  shouldUpdate(dirty: DirtyFlags): boolean {
    if (dirty.presence) return true;
    const id = this.marker?.mainFrameId;
    if (!id) return false;
    return dirty.nodes.has('__all__') || dirty.nodes.has(id);
  }

  update(_dirty: DirtyFlags): void {
    this.draw();
  }

  /** World-space rect of each currently drawn thumbnail. Kept in sync with
   *  what `draw()` lays out, for the click handler to hit-test. */
  getRailRects(): RailRect[] {
    return this.rects.map((r) => ({ layoutId: r.layoutId, world: { ...r.world } }));
  }

  private draw(): void {
    const root = this.root;
    if (!root) return;

    const marker = this.marker;
    if (!marker) {
      this.teardown();
      return;
    }

    const graph = this.context.state.getGraph();
    if (!graph.getNode(marker.mainFrameId)) {
      this.teardown();
      return;
    }

    const bounds = getNodeWorldBounds(graph, marker.mainFrameId);
    if (bounds.width <= 0 || bounds.height <= 0) {
      // Transient (frame not laid out yet) — drop the sprite display objects but
      // KEEP the loaded-texture cache so we don't thrash decode while it settles.
      this.removeSprites();
      return;
    }

    const thumbW = Math.min(marker.widthRatio * bounds.width, MAX_THUMB_WIDTH);
    const thumbH = thumbW * (bounds.height / bounds.width);
    const x = bounds.x + bounds.width + marker.gap;

    const nextSprites: CachedSprite[] = [];
    const nextRects: RailRect[] = [];
    const reused = new Set<CachedSprite>();
    let y = bounds.y;

    for (const item of marker.items) {
      const tex = this.textures.get(item.image);
      if (!tex) {
        // Not decoded yet — kick off the async load and SKIP this frame. Never
        // size a sprite against an unloaded (0×0) texture: `sprite.width = w`
        // would compute `scale = w / 0 = Infinity` → NaN vertices → corrupted
        // batch geometry → `glDrawElements: insufficient buffer size`. The load
        // calls `requestRender()` on completion so the next draw picks it up.
        this.ensureTextureLoaded(item.image);
        continue;
      }

      const key = `${item.layoutId}|${item.image}`;
      let cached = this.sprites.find((s) => s.key === key && !reused.has(s));
      if (!cached) {
        const sprite = new Sprite(tex);
        root.addChild(sprite);
        cached = { key, sprite };
      }
      reused.add(cached);

      cached.sprite.x = x;
      cached.sprite.y = y;
      // Safe: `tex` is fully loaded, so scale = thumbW / tex.width is finite.
      cached.sprite.width = thumbW;
      cached.sprite.height = thumbH;
      cached.sprite.label = item.layoutId;

      nextSprites.push(cached);
      nextRects.push({
        layoutId: item.layoutId,
        world: { x, y, width: thumbW, height: thumbH },
      });

      y += thumbH + marker.gap;
    }

    // Destroy stale sprite display objects (NOT their textures — the texture
    // cache persists across marker updates so an L0↔L1 swap reuses thumbnails).
    for (const stale of this.sprites) {
      if (!reused.has(stale)) stale.sprite.destroy();
    }

    this.sprites = nextSprites;
    this.rects = nextRects;
  }

  /** Async-load a thumbnail's texture (once), then request a redraw so the next
   *  draw renders it. Only keeps the texture if its item is still in the marker. */
  private ensureTextureLoaded(image: string): void {
    if (this.textures.has(image) || this.loading.has(image)) return;
    this.loading.add(image);
    void loadThumbnailTexture(image).then((tex) => {
      this.loading.delete(image);
      if (!tex) return;
      if (this.marker && this.marker.items.some((it) => it.image === image)) {
        this.textures.set(image, tex);
        this.context.requestRender();
      } else {
        // Marker cleared/changed mid-load — this thumbnail is no longer wanted.
        tex.destroy(true);
      }
    });
  }

  /** Remove sprite display objects (textures stay cached). */
  private removeSprites(): void {
    for (const s of this.sprites) s.sprite.destroy();
    this.sprites = [];
    this.rects = [];
  }

  /** Full teardown: sprites + the GPU texture cache. */
  private teardown(): void {
    this.removeSprites();
    for (const tex of this.textures.values()) tex.destroy(true);
    this.textures.clear();
    this.loading.clear();
  }

  destroy(): void {
    this.offKeyed?.();
    this.offKeyed = null;
    this.marker = null;
    this.teardown();
    this.root?.destroy({ children: true });
    this.root = null;
  }
}
