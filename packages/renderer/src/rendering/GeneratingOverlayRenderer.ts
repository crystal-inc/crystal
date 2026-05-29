// packages/renderer/src/rendering/GeneratingOverlayRenderer.ts
import { Container, Graphics } from 'pixi.js';
import { getNodeWorldBounds } from '@repo/engine/geometry';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';
import {
  SKELETON_RADIUS,
  SKELETON_BORDER_RADIUS,
  SKELETON_IMAGE_FILL_DARK,
  SKELETON_IMAGE_FILL_LIGHT,
  SKELETON_IMAGE_FILL_ALPHA,
  SKELETON_IMAGE_BORDER_COLOR,
  SKELETON_IMAGE_BORDER_WIDTH,
  SKELETON_IMAGE_BORDER_ALPHA,
  SKELETON_IMAGE_GLYPH_COLOR,
  SKELETON_IMAGE_GLYPH_ALPHA,
  SKELETON_IMAGE_GLYPH_FRAC,
  SKELETON_IMAGE_GLYPH_MIN_PX,
  SKELETON_IMAGE_GLYPH_MAX_PX,
} from '../config';
import { appearFadeAlpha, removeFadeAlpha } from './generatingOverlayPhase';

/**
 * Marker key prefix written by the AI agent producer (`@repo/ai`) on run start.
 * Full key shape: `ai/generating/{id}`. The renderer is producer-agnostic
 * — it only knows the prefix + the payload shape it parses below.
 */
const GENERATING_KEY_PATTERN = 'ai/generating/*';

type ScreenBounds = { x: number; y: number; width: number; height: number };

/** Element skeleton shape hint — drives the placeholder geometry.
 *  - `image`   — Stitch-style IMAGE placeholder: a rounded rect with a FAINT
 *    theme-aware fill + a thin AI_PINK border and a centered "image" glyph
 *    (mountain triangle + sun circle) in AI_PINK. This is the ONLY placeholder
 *    Stitch draws — shown on image leaves until the real image arrives.
 *  - everything else — NO placeholder is drawn. Text / buttons / containers show
 *    their real content with no skeleton; their transparent layout placeholder
 *    just reserves the slot. These shape values are accepted by the parser for
 *    back-compat but render nothing. */
export type SkeletonShape = 'image' | 'box' | 'bars' | 'surface' | 'border';

/**
 * The two marker shapes the overlay accepts, parsed defensively (the renderer
 * must NOT import `@repo/ai`):
 *
 *  - FRAME (legacy / back-compat): parsed but NEVER drawn. Stitch shows no
 *    chrome on the screen frame — no edge-glow, no accent border. The producer
 *    no longer writes frame markers; we keep parsing them so a stray legacy push
 *    is a harmless no-op rather than a malformed-drop.
 *      `{ frameId, bounds? }`               — legacy shape
 *      `{ kind: 'frame', id, bounds? }`     — explicit shape
 *
 *  - ELEMENT: the only drawn marker. `shape: 'image'` draws the Stitch image
 *    placeholder (faint box + thin pink border + image glyph); any other shape
 *    draws nothing.
 *      `{ kind: 'element', id, bounds?, shape }`
 *      (`shape` defaults to `'box'` when absent — which draws nothing.)
 */
type GeneratingMarker =
  | { kind: 'frame'; id: string; bounds?: ScreenBounds }
  | { kind: 'element'; id: string; bounds?: ScreenBounds; shape: SkeletonShape };

function isBounds(v: unknown): v is ScreenBounds {
  if (typeof v !== 'object' || v === null) return false;
  const b = v as Record<string, unknown>;
  return (
    typeof b.x === 'number' &&
    typeof b.y === 'number' &&
    typeof b.width === 'number' &&
    typeof b.height === 'number'
  );
}

/**
 * Parse an opaque keyed-presence value into a `GeneratingMarker`, or `null` if
 * malformed. Accepts the legacy `{ frameId, bounds? }` shape, the explicit
 * `{ kind: 'frame', id, bounds? }` shape, and the element skeleton
 * `{ kind: 'element', id, bounds?, shape }` shape. For BOTH frame and element
 * markers `bounds` is OPTIONAL — the renderer resolves bounds live from the
 * scene by id and uses payload `bounds` only as a fallback. The `shape` field
 * defaults to `'box'` when absent or unrecognized. Frame markers parse but are
 * never drawn (the frame gets no treatment in the Stitch theatre).
 */
export function parseGeneratingMarker(v: unknown): GeneratingMarker | null {
  if (typeof v !== 'object' || v === null) return null;
  const m = v as Record<string, unknown>;

  // Legacy frame shape: { frameId, bounds? }.
  if (typeof m.frameId === 'string') {
    return { kind: 'frame', id: m.frameId, bounds: isBounds(m.bounds) ? m.bounds : undefined };
  }

  // Explicit shapes require a string id.
  if (typeof m.id !== 'string') return null;

  if (m.kind === 'frame') {
    return { kind: 'frame', id: m.id, bounds: isBounds(m.bounds) ? m.bounds : undefined };
  }

  if (m.kind === 'element') {
    const shape: SkeletonShape =
      m.shape === 'image'
        ? 'image'
        : m.shape === 'border'
          ? 'border'
          : m.shape === 'bars'
            ? 'bars'
            : m.shape === 'surface'
              ? 'surface'
              : 'box';
    const bounds = isBounds(m.bounds) ? m.bounds : undefined;
    return { kind: 'element', id: m.id, bounds, shape };
  }

  return null;
}

/** Per-id removal-fade tracking — set when a marker is cleared. */
interface RemovingState {
  /** elapsedMs value at which the fade began. */
  removeStartMs: number;
  /** The marker snapshot to keep drawing (faded) until the fade completes. */
  marker: GeneratingMarker;
}

/**
 * Draws the AI "generation theatre" placeholders over `ai/generating/{id}` keyed
 * presence markers. Matching Google Stitch exactly, the ONLY treatment is the
 * IMAGE placeholder: a rounded rect with a faint theme-aware fill + a thin
 * AI_PINK border and a centered "image" glyph (mountain triangle + sun circle)
 * in AI_PINK, drawn over `{ kind: 'element', shape: 'image' }` markers until the
 * real image swaps in.
 *
 *  - The screen FRAME gets NO treatment (no edge-glow, no border).
 *  - Text / buttons / containers get NO placeholder — they reveal real with no
 *    skeleton; their markers (if any) draw nothing.
 *
 * Lives on the UI (screen-space) layer and animates from the `tick(deltaMs)`
 * hook, re-arming `requestAnimation` while any marker (or in-flight removal
 * fade) exists so idle scenes stay cheap. Only `appearFadeAlpha` /
 * `removeFadeAlpha` ease the image-icon in/out.
 */
export class GeneratingOverlayRenderer extends BaseRenderer {
  readonly name = 'generatingOverlay';
  /** Root holding the image-placeholder graphics. */
  private root: Container | null = null;
  /** Graphics the image placeholders are drawn into (redrawn each tick). */
  private base: Graphics | null = null;
  /** Active markers keyed by element/frame id (last writer wins per id). */
  private markers = new Map<string, GeneratingMarker>();
  /** Ids mid removal fade (placeholder fading out after its marker cleared). */
  private removing = new Map<string, RemovingState>();
  /** elapsedMs at which each active marker first appeared → drives the fade-in. */
  private appearedAt = new Map<string, number>();
  private elapsedMs = 0;
  private hasDrawn = false;
  private offKeyed: (() => void) | null = null;

  /** Single gate so OS reduce-motion can suppress the fade animation. When
   *  false, the image placeholder renders fully opaque (no fade). */
  private animationsEnabled = true;

  init(context: EngineContext): void {
    super.init(context);
    this.root = new Container();
    this.root.interactive = false;

    this.base = new Graphics();
    this.base.interactive = false;

    this.root.addChild(this.base);
    context.layers.ui.addChild(this.root);

    this.offKeyed = context.presence.subscribeKeyed(
      GENERATING_KEY_PATTERN,
      (_userId, key, value) => {
        const id = this.idFromKey(key);
        if (value == null) {
          // Marker cleared. The image placeholder quick-fades out.
          this.beginRemoveOrDrop(id);
        } else {
          const marker = parseGeneratingMarker(value);
          if (!marker) return; // ignore malformed pushes (don't nuke a live overlay)
          this.markers.set(marker.id, marker);
          // A fresh marker for this id cancels any in-flight removal fade.
          this.removing.delete(marker.id);
          // Record first-appearance so the placeholder fades IN rather than popping.
          if (!this.appearedAt.has(marker.id)) this.appearedAt.set(marker.id, this.elapsedMs);
        }
        // Wake the loop so tick() picks up the change immediately.
        context.requestRender();
      },
    );
  }

  /** `ai/generating/{id}` → `{id}`. */
  private idFromKey(key: string): string {
    const slash = key.lastIndexOf('/');
    return slash >= 0 ? key.slice(slash + 1) : key;
  }

  /**
   * Marker removed for `id`. The image placeholder quick-fades out (we keep the
   * last marker snapshot so we still have its shape + bounds).
   */
  private beginRemoveOrDrop(id: string): void {
    const existing = this.markers.get(id);
    this.markers.delete(id);
    this.appearedAt.delete(id);
    if (existing && !this.removing.has(id)) {
      this.removing.set(id, { removeStartMs: this.elapsedMs, marker: existing });
    }
  }

  // Drawing is driven from tick() (continuous animation), not from the
  // dirty-gated update() path — tick runs every frame while we re-arm
  // requestAnimation, update() only on discrete state changes.
  shouldUpdate(_dirty: DirtyFlags): boolean {
    return false;
  }

  update(_dirty: DirtyFlags): void {
    // no-op — see tick()
  }

  tick(deltaMs: number): void {
    if (!this.base) return;

    if (this.markers.size === 0 && this.removing.size === 0) {
      // Idle: clear once, don't re-arm animation.
      if (this.hasDrawn) {
        this.base.clear();
        this.hasDrawn = false;
        this.context.requestRender();
      }
      this.elapsedMs = 0;
      return;
    }

    // Advance the clock even when reduce-motion is on so removal fades progress.
    this.elapsedMs += deltaMs;
    this.draw();
    // Keep the rAF loop warm for the next frame while anything is generating.
    this.context.requestAnimation();
  }

  /** Resolve a node's screen bounds: prefer LIVE scene bounds (tracks
   *  auto-layout reflow / late-settling frames), fall back to the payload
   *  bounds. */
  private nodeScreenBounds(id: string, fallback?: ScreenBounds): ScreenBounds | null {
    const { x: vpX, y: vpY, scale } = this.context.state.getViewport();
    const graph = this.context.state.getGraph();
    if (graph.getNode(id)) {
      const w = getNodeWorldBounds(graph, id);
      return {
        x: w.x * scale + vpX,
        y: w.y * scale + vpY,
        width: w.width * scale,
        height: w.height * scale,
      };
    }
    if (fallback) {
      return {
        x: fallback.x * scale + vpX,
        y: fallback.y * scale + vpY,
        width: fallback.width * scale,
        height: fallback.height * scale,
      };
    }
    return null;
  }

  private draw(): void {
    const base = this.base;
    if (!base) return;
    base.clear();
    this.hasDrawn = true;

    for (const marker of this.markers.values()) {
      // Fade the placeholder IN on first appearance, 1 when motion off.
      const appear = this.animationsEnabled
        ? appearFadeAlpha(this.elapsedMs - (this.appearedAt.get(marker.id) ?? this.elapsedMs))
        : 1;
      this.drawMarker(base, marker, appear);
    }

    // In-flight removal fades — keep drawing each marker, fading out.
    for (const [id, rem] of this.removing) {
      const fade = removeFadeAlpha(this.elapsedMs - rem.removeStartMs);
      if (fade <= 0) {
        this.removing.delete(id);
        continue;
      }
      this.drawMarker(base, rem.marker, fade);
    }
  }

  /**
   * Draw one marker. Frame markers draw NOTHING (the frame gets no treatment).
   * Element markers: `'image'` → the Stitch image placeholder; `'border'` → a thin
   * pink outline at the element's bounds (the "incoming element" box drawn just
   * before the real element fills it — Stitch's border→element rhythm); every other
   * shape draws nothing.
   */
  private drawMarker(base: Graphics, marker: GeneratingMarker, fade: number): void {
    if (marker.kind === 'frame') return; // frame gets no treatment
    if (marker.shape !== 'image' && marker.shape !== 'border') return;
    const bounds = this.nodeScreenBounds(marker.id, marker.bounds);
    if (!bounds) return;
    if (marker.shape === 'image') this.drawImagePlaceholder(base, marker.id, bounds, fade);
    else this.drawBorder(base, bounds, fade);
  }

  /**
   * A thin AI_PINK rounded outline at the element's bounds — the "border" shown
   * just before the real element appears (border → element). No fill; the real
   * element fills it on reveal.
   */
  private drawBorder(g: Graphics, b: ScreenBounds, fade: number): void {
    if (b.width <= 0 || b.height <= 0 || fade <= 0.001) return;
    const radius = Math.min(SKELETON_BORDER_RADIUS, b.width / 2, b.height / 2);
    g.roundRect(b.x, b.y, b.width, b.height, radius);
    g.stroke({
      width: SKELETON_IMAGE_BORDER_WIDTH,
      color: SKELETON_IMAGE_BORDER_COLOR,
      alpha: SKELETON_IMAGE_BORDER_ALPHA * fade,
    });
  }

  /**
   * Stitch-style IMAGE placeholder: a rounded rect with a FAINT theme-aware fill
   * + a thin AI_PINK border, and a CENTERED "image" glyph drawn in AI_PINK — a
   * mountain (filled triangle) plus a small sun (circle) in the upper area. The
   * glyph scales to ~40% of the box's min dimension, clamped to a sane screen-px
   * range, centered. `fade` carries the appear/remove fade so the placeholder
   * eases in/out. Theme-aware fill via the bg-luminance palette.
   */
  private drawImagePlaceholder(g: Graphics, id: string, b: ScreenBounds, fade: number): void {
    if (b.width <= 0 || b.height <= 0 || fade <= 0.001) return;
    const radius = Math.min(SKELETON_RADIUS, b.width / 2, b.height / 2);
    const light = this.backgroundIsLight(id);
    const fillColor = light ? SKELETON_IMAGE_FILL_LIGHT : SKELETON_IMAGE_FILL_DARK;

    // Faint box fill + thin pink border.
    g.roundRect(b.x, b.y, b.width, b.height, radius);
    g.fill({ color: fillColor, alpha: SKELETON_IMAGE_FILL_ALPHA * fade });
    g.roundRect(b.x, b.y, b.width, b.height, radius);
    g.stroke({
      width: SKELETON_IMAGE_BORDER_WIDTH,
      color: SKELETON_IMAGE_BORDER_COLOR,
      alpha: SKELETON_IMAGE_BORDER_ALPHA * fade,
    });

    // Centered "image" glyph (mountain triangle + sun circle), scaled to the box.
    const glyph = Math.max(
      SKELETON_IMAGE_GLYPH_MIN_PX,
      Math.min(SKELETON_IMAGE_GLYPH_MAX_PX, Math.min(b.width, b.height) * SKELETON_IMAGE_GLYPH_FRAC),
    );
    // Don't draw a glyph that won't fit inside the box at all.
    if (glyph > b.width || glyph > b.height) return;
    const cx = b.x + b.width / 2;
    const cy = b.y + b.height / 2;
    const half = glyph / 2;
    const left = cx - half;
    const top = cy - half;
    const glyphAlpha = SKELETON_IMAGE_GLYPH_ALPHA * fade;

    // Mountain: a filled triangle sitting on the glyph's lower edge, peak in the
    // lower-middle so it reads as a hill against the box.
    g.poly([
      left, top + glyph, // bottom-left
      left + glyph * 0.42, top + glyph * 0.45, // peak
      left + glyph, top + glyph, // bottom-right
    ]);
    g.fill({ color: SKELETON_IMAGE_GLYPH_COLOR, alpha: glyphAlpha });

    // Sun: a small circle in the upper-right area.
    g.circle(left + glyph * 0.74, top + glyph * 0.26, glyph * 0.13);
    g.fill({ color: SKELETON_IMAGE_GLYPH_COLOR, alpha: glyphAlpha });
  }

  /** Walk up the element's ancestors to the nearest opaque solid fill and decide
   *  if the background behind it is light (luminance > 0.5). Falls back to the
   *  app theme when no opaque fill is found in the chain. Drives the image
   *  placeholder's theme-aware faint fill (light wash on dark bg, dark on light). */
  private backgroundIsLight(id: string): boolean {
    const graph = this.context.state.getGraph();
    let cur = graph.getNode(id);
    let guard = 0;
    while (cur && guard < 64) {
      const fills = cur.components.fills?.fills;
      if (fills) {
        for (const f of fills) {
          if (f.visible && f.opacity > 0 && f.paint.type === 'solid' && f.paint.color.a > 0.5) {
            const { r, g, b } = f.paint.color; // 0–1
            return 0.299 * r + 0.587 * g + 0.114 * b > 0.5;
          }
        }
      }
      cur = cur.parentId ? graph.getNode(cur.parentId) : undefined;
      guard += 1;
    }
    return this.context.state.getTheme().theme === 'light';
  }

  destroy(): void {
    this.offKeyed?.();
    this.offKeyed = null;
    this.markers.clear();
    this.removing.clear();
    this.appearedAt.clear();
    this.root?.destroy({ children: true });
    this.root = null;
    this.base = null;
  }
}
