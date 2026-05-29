// packages/renderer/src/rendering/GeneratingOverlayRenderer.ts
import { Container, FillGradient, Graphics } from 'pixi.js';
import { getNodeWorldBounds } from '@repo/engine/geometry';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';
import {
  GENERATING_BORDER_COLOR,
  GENERATING_BORDER_WIDTH,
  SKELETON_RADIUS,
  SKELETON_DOT_COLOR_LO,
  SKELETON_DOT_COLOR_LO_LIGHT,
  SKELETON_DOT_COLOR_HI,
  SKELETON_DOT_SPACING,
  SKELETON_DOT_BASE_RADIUS,
  SKELETON_DOT_MAX_RADIUS,
  SKELETON_DOT_BASE_ALPHA,
  SKELETON_DOT_PEAK_ALPHA,
  SKELETON_BLOB_SIGMA_FRAC,
  SKELETON_BLOB_DRIFT_FRAC,
  SKELETON_BLOB_SPEED,
  SKELETON_GHOST_COLOR_DARK,
  SKELETON_GHOST_COLOR_LIGHT,
  SKELETON_GHOST_ALPHA,
  SKELETON_PLAIN_ALPHA,
  SKELETON_DOT_MIN_REGION_PX,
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
  FRAME_EDGE_GLOW_COLOR,
  FRAME_EDGE_GLOW_SIZE_PX,
  FRAME_EDGE_GLOW_ALPHA,
} from '../config';
import {
  computeGeneratingPhase,
  appearFadeAlpha,
  removeFadeAlpha,
  blobCenterFrac,
  gaussianFalloff,
} from './generatingOverlayPhase';

/** Per-element randomized dot-field params, seeded from the element id so adjacent
 *  simultaneously-generating elements look distinct (not a repeating grid). */
interface BlobParams {
  phase: number;
  sigmaMul: number;
  driftMul: number;
  speedMul: number;
}

/**
 * Marker key prefix written by the AI agent producer (`@repo/ai`) on run start.
 * Full key shape: `ai/generating/{id}`. The renderer is producer-agnostic
 * — it only knows the prefix + the payload shape it parses below.
 */
const GENERATING_KEY_PATTERN = 'ai/generating/*';

type ScreenBounds = { x: number; y: number; width: number; height: number };

/** Element skeleton shape hint — drives the placeholder geometry.
 *  - `image`   — Stitch-style IMAGE placeholder: a rounded rect with a faint
 *    theme-aware fill + a thin AI_PINK border and a centered "image" glyph
 *    (mountain + sun) in AI_PINK. The ONLY placeholder kind in the sample flow,
 *    shown on image leaves until the real image arrives.
 *  - `box`     — full dot-field blob inside a rounded rect (legacy, stream-mode).
 *  - `bars`    — same field, text-oriented (legacy, stream-mode).
 *  - `surface` — a FLAT ghost card body with NO dot-field (legacy container
 *    ghost; unused by the Stitch sample flow). */
export type SkeletonShape = 'image' | 'box' | 'bars' | 'surface';

/**
 * The two marker shapes the overlay accepts, parsed defensively (the renderer
 * must NOT import `@repo/ai`):
 *
 *  - FRAME (existing + back-compat): an EDGE-only pink glow fading inward from
 *    the frame's border (content area stays clear) + a SUBTLE sharp pink accent
 *    line. No dot field. Frame `bounds` is OPTIONAL — the renderer live-looks-up
 *    the frame's bounds by id from the scene; `bounds` is a fallback.
 *      `{ frameId, bounds? }`               — legacy shape
 *      `{ kind: 'frame', id, bounds? }`     — explicit shape
 *
 *  - ELEMENT (new): a field of SMALL grey↔pink dots filling the element's shape
 *    (a box, or stacked bar regions), each dot driven by organic PERLIN noise.
 *    The dots ARE the skeleton. Shows while the marker exists; quick-fades out on
 *    removal.
 *      `{ kind: 'element', id, bounds?, shape: 'box' | 'bars' }`
 *      (`shape` defaults to `'box'` when absent.)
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
 * defaults to `'box'` when absent or unrecognized (any element marker is "show
 * skeleton").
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

/** Channels of a 0xRRGGBB int — used by the dot grey→pink colour lerp. */
function channels(hex: number): [number, number, number] {
  return [(hex >> 16) & 0xff, (hex >> 8) & 0xff, hex & 0xff];
}
const DOT_LO_RGB_DARK = channels(SKELETON_DOT_COLOR_LO);
const DOT_LO_RGB_LIGHT = channels(SKELETON_DOT_COLOR_LO_LIGHT);
const DOT_HI_RGB = channels(SKELETON_DOT_COLOR_HI);

/** Frame edge-glow colour channels (baked into per-stop rgba() strings). */
const [GLOW_R, GLOW_G, GLOW_B] = channels(FRAME_EDGE_GLOW_COLOR);

/** Lerp the (theme-aware) baseline grey → pink by t∈[0,1] → 0xRRGGBB int. */
function lerpHex(loRgb: readonly [number, number, number], t: number): number {
  const r = Math.round(loRgb[0] + (DOT_HI_RGB[0] - loRgb[0]) * t);
  const g = Math.round(loRgb[1] + (DOT_HI_RGB[1] - loRgb[1]) * t);
  const b = Math.round(loRgb[2] + (DOT_HI_RGB[2] - loRgb[2]) * t);
  return (r << 16) | (g << 8) | b;
}

/**
 * Draws the AI "generation theatre" treatments over `ai/generating/{id}` keyed
 * presence markers. Two kinds:
 *
 *  - FRAME markers → an EDGE-only pink glow: four inward linear-gradient strips
 *    (top / bottom / left / right) in `AI_PINK` fading edge → transparent over
 *    `FRAME_EDGE_GLOW_SIZE_PX`, plus a SUBTLE sharp pink accent line. The content
 *    area stays clear — no dots on the frame. The frame's bounds are looked up
 *    LIVE from the scene by id so the glow tracks the committed frame, falling
 *    back to payload bounds.
 *  - ELEMENT markers → a field of SMALL grey↔pink dots filling the element's
 *    shape (box → its rounded-rect; bars → the bar regions), each dot driven by
 *    organic PERLIN noise (radius / colour / alpha all from the noise value), so
 *    the skeleton reads as a living grey-pink cloud. Element bounds are looked up
 *    LIVE from the scene by id so the dot-field TRACKS auto-layout reflow,
 *    falling back to payload bounds.
 *
 * Lives on the UI (screen-space) layer and animates from the `tick(deltaMs)`
 * hook, re-arming `requestAnimation` every frame while any marker (or in-flight
 * removal fade) exists so idle scenes stay cheap.
 */
export class GeneratingOverlayRenderer extends BaseRenderer {
  readonly name = 'generatingOverlay';
  /** Root holding the dot-fields (behind) + the base (frame edge-glow + lines). */
  private root: Container | null = null;
  /** Graphics holding the per-element dot-fields (drawn each tick). */
  private dots: Graphics | null = null;
  /** Frame edge-glow strips + accent lines (everything except element dots). */
  private base: Graphics | null = null;
  /** Active markers keyed by element/frame id (last writer wins per id). */
  private markers = new Map<string, GeneratingMarker>();
  /** Ids mid removal fade (skeleton/frame fading out after its marker cleared). */
  private removing = new Map<string, RemovingState>();
  /** elapsedMs at which each active marker first appeared → drives the fade-in. */
  private appearedAt = new Map<string, number>();
  private elapsedMs = 0;
  private hasDrawn = false;
  private offKeyed: (() => void) | null = null;

  /** Single gate so OS reduce-motion can suppress animation. When false, the
   *  dot-field renders as a static cloud (time frozen) and the frame glow is
   *  static. */
  private animationsEnabled = true;

  init(context: EngineContext): void {
    super.init(context);
    this.root = new Container();
    this.root.interactive = false;

    // Dot-fields go BEHIND the base so the frame edge-glow + accent lines read on
    // top (frame + element markers don't overlap in practice, but the layering
    // keeps the frame treatment crisp if they ever do).
    this.dots = new Graphics();
    this.dots.interactive = false;

    this.base = new Graphics();
    this.base.interactive = false;

    this.root.addChild(this.dots);
    this.root.addChild(this.base);
    context.layers.ui.addChild(this.root);

    this.offKeyed = context.presence.subscribeKeyed(
      GENERATING_KEY_PATTERN,
      (_userId, key, value) => {
        const id = this.idFromKey(key);
        if (value == null) {
          // Marker cleared. Element + frame markers quick-fade out.
          this.beginRemoveOrDrop(id);
        } else {
          const marker = parseGeneratingMarker(value);
          if (!marker) return; // ignore malformed pushes (don't nuke a live overlay)
          this.markers.set(marker.id, marker);
          // A fresh marker for this id cancels any in-flight removal fade.
          this.removing.delete(marker.id);
          // Record first-appearance so the ghost fades IN rather than popping.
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
   * Marker removed for `id`. Both element + frame markers quick-fade out (we keep
   * the last marker snapshot so we still have its shape + bounds).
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
    if (!this.base || !this.dots) return;

    if (this.markers.size === 0 && this.removing.size === 0) {
      // Idle: clear once, don't re-arm animation.
      if (this.hasDrawn) {
        this.base.clear();
        this.dots.clear();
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
   *  bounds. Shared by frame + element markers. */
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

  /** The skeleton region for an element — ALWAYS its full bounds. We ghost the
   *  element's real box rather than synthesizing thin centered text-line bars,
   *  which made tall text blocks read as a few narrow floating lines. A genuinely
   *  thin element stays thin (its real bounds are thin); a tall text block ghosts
   *  at full height. `shape` only influences corner rounding downstream. */
  private skeletonRects(_shape: SkeletonShape, b: ScreenBounds): ScreenBounds[] {
    return [b];
  }

  private draw(): void {
    const base = this.base;
    const dots = this.dots;
    if (!base || !dots) return;
    base.clear();
    dots.clear();
    this.hasDrawn = true;

    const phase = this.animationsEnabled
      ? computeGeneratingPhase(this.elapsedMs)
      : { borderAlpha: 1 };
    // Flow clock: seconds while animating, frozen at 0 under reduce-motion.
    const timeSec = this.animationsEnabled ? this.elapsedMs / 1000 : 0;

    for (const marker of this.markers.values()) {
      // Fade the ghost IN on first appearance (eases the cascade), 1 when motion off.
      const appear = this.animationsEnabled
        ? appearFadeAlpha(this.elapsedMs - (this.appearedAt.get(marker.id) ?? this.elapsedMs))
        : 1;
      if (marker.kind === 'frame') {
        const fb = this.nodeScreenBounds(marker.id, marker.bounds);
        if (!fb) continue;
        this.drawFrameEdgeGlow(base, fb, phase.borderAlpha, appear);
        continue;
      }
      const bounds = this.nodeScreenBounds(marker.id, marker.bounds);
      if (!bounds) continue;
      this.drawElement(dots, base, marker.id, marker.shape, bounds, timeSec, appear);
    }

    // In-flight removal fades — keep drawing each marker, fading out.
    for (const [id, rem] of this.removing) {
      const fade = removeFadeAlpha(this.elapsedMs - rem.removeStartMs);
      if (fade <= 0) {
        this.removing.delete(id);
        continue;
      }
      if (rem.marker.kind === 'frame') {
        const fb = this.nodeScreenBounds(rem.marker.id, rem.marker.bounds);
        if (!fb) {
          this.removing.delete(id);
          continue;
        }
        this.drawFrameEdgeGlow(base, fb, phase.borderAlpha, fade);
        continue;
      }
      const bounds = this.nodeScreenBounds(rem.marker.id, rem.marker.bounds);
      if (!bounds) {
        this.removing.delete(id);
        continue;
      }
      this.drawElement(dots, base, rem.marker.id, rem.marker.shape, bounds, timeSec, fade);
    }
  }

  /**
   * Dispatch an element marker to its drawing path. `image` → the Stitch-style
   * image-icon placeholder (pink-bordered box + mountain/sun glyph) on the BASE
   * graphics. Everything else → the legacy dot-field skeleton on the DOTS
   * graphics (stream-mode back-compat).
   */
  private drawElement(
    _dots: Graphics,
    base: Graphics,
    id: string,
    _shape: SkeletonShape,
    bounds: ScreenBounds,
    timeSec: number,
    fade: number,
  ): void {
    this.drawPlainBox(base, id, bounds, timeSec, fade);
  }

  /**
   * The element placeholder — a PLAIN neutral rounded box ("kwadrat"). No glyph,
   * no dots, no border: a flat theme-aware wash (light on dark themes, dark on
   * light) that reads as "an element will land here", shown until the element
   * reveals to real. Gentle per-element breathe so it's not dead. `fade` carries
   * the appear/remove easing.
   */
  private drawPlainBox(g: Graphics, id: string, b: ScreenBounds, timeSec: number, fade: number): void {
    if (b.width <= 0 || b.height <= 0 || fade <= 0.001) return;
    const radius = Math.min(SKELETON_RADIUS, b.width / 2, b.height / 2);
    const color = this.backgroundIsLight(id) ? SKELETON_GHOST_COLOR_LIGHT : SKELETON_GHOST_COLOR_DARK;
    // Subtle breathe, desynced per element by a cheap id-derived phase.
    const phase = (id.charCodeAt(0) + id.length) % 7;
    const breathe = 0.88 + 0.12 * Math.sin(timeSec * 1.6 + phase);
    g.roundRect(b.x, b.y, b.width, b.height, radius);
    g.fill({ color, alpha: SKELETON_PLAIN_ALPHA * breathe * fade });
  }

  /**
   * Stitch-style IMAGE placeholder: a rounded rect with a FAINT theme-aware fill
   * + a thin AI_PINK border, and a CENTERED "image" glyph drawn in AI_PINK — a
   * mountain (filled triangle) plus a small sun (circle) in the upper area. The
   * glyph scales to ~40% of the box's min dimension, clamped to a sane screen-px
   * range, centered. `fade` carries the appear/remove fade so the placeholder
   * eases in/out. Theme-aware fill via the same bg-luminance palette the dot
   * skeleton uses.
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

  /**
   * EDGE-only pink glow for a generating frame: four inward linear-gradient
   * strips (top / bottom / left / right) in `FRAME_EDGE_GLOW_COLOR`, each fading
   * from full glow at the frame border to transparent `FRAME_EDGE_GLOW_SIZE_PX`
   * inward — so the content area stays clear. The peak alpha gently breathes via
   * `borderAlpha` (shared with the accent line). Plus a SUBTLE sharp-cornered
   * pink accent line just on the border. Glow strips are clipped to the frame
   * (the inward depth is capped at half the frame's extent so a thin frame
   * doesn't double-cover its center).
   */
  private drawFrameEdgeGlow(
    g: Graphics,
    b: ScreenBounds,
    borderAlpha: number,
    fade: number,
  ): void {
    if (b.width <= 0 || b.height <= 0) return;
    const peak = FRAME_EDGE_GLOW_ALPHA * borderAlpha * fade;
    const depthV = Math.min(FRAME_EDGE_GLOW_SIZE_PX, b.height / 2);
    const depthH = Math.min(FRAME_EDGE_GLOW_SIZE_PX, b.width / 2);

    // FillGradient color stops don't carry a separate alpha, so the alpha is
    // baked into a CSS `rgba()` string per stop: peak-alpha pink at the edge →
    // transparent pink inward.
    const edgeColor = `rgba(${GLOW_R}, ${GLOW_G}, ${GLOW_B}, ${peak})`;
    const innerColor = `rgba(${GLOW_R}, ${GLOW_G}, ${GLOW_B}, 0)`;

    // Each strip is a rect filled with a global-space linear gradient that runs
    // peak-alpha pink (at the edge) → transparent pink (inward). textureSpace
    // 'global' so the gradient is positioned in the same screen space as the
    // rect we draw.
    const strip = (
      x: number,
      y: number,
      w: number,
      h: number,
      start: { x: number; y: number },
      end: { x: number; y: number },
    ) => {
      if (w <= 0 || h <= 0) return;
      const gradient = new FillGradient({
        type: 'linear',
        start,
        end,
        colorStops: [
          { offset: 0, color: edgeColor },
          { offset: 1, color: innerColor },
        ],
        textureSpace: 'global',
      });
      g.rect(x, y, w, h);
      g.fill(gradient);
    };

    const left = b.x;
    const top = b.y;
    const right = b.x + b.width;
    const bottom = b.y + b.height;

    // Top: gradient runs top edge → down.
    strip(left, top, b.width, depthV, { x: 0, y: top }, { x: 0, y: top + depthV });
    // Bottom: gradient runs bottom edge → up.
    strip(left, bottom - depthV, b.width, depthV, { x: 0, y: bottom }, { x: 0, y: bottom - depthV });
    // Left: gradient runs left edge → right.
    strip(left, top, depthH, b.height, { x: left, y: 0 }, { x: left + depthH, y: 0 });
    // Right: gradient runs right edge → left.
    strip(right - depthH, top, depthH, b.height, { x: right, y: 0 }, { x: right - depthH, y: 0 });

    // Subtle sharp pink accent line on the border.
    g.rect(b.x, b.y, b.width, b.height);
    g.stroke({ width: GENERATING_BORDER_WIDTH, color: GENERATING_BORDER_COLOR, alpha: borderAlpha * fade });
  }

  /**
   * Element dot-field skeleton — the ChatGPT "Creating image" look. A UNIFORM grid
   * of tiny faint dots fills the element's shape; a SINGLE soft gaussian "blob"
   * (one moving spotlight, position from `blobCenterFrac`) drifts around the region
   * and raises each dot's radius / alpha / pinkness by its `gaussianFalloff`
   * intensity `v ∈ [0,1]`:
   *   radius = BASE_RADIUS + (MAX_RADIUS - BASE_RADIUS) * v
   *   alpha  = (BASE_ALPHA + (PEAK_ALPHA - BASE_ALPHA) * v) * fade
   *   colour = lerp(grey → pink, v)
   * One smooth concentration per element → clean + premium, never a busy matrix.
   * Drawn with plain `Graphics` (one circle per cell), redrawn each tick. Box →
   * clipped to a rounded rect; bars → dots fill the bar regions. `phase`
   * desyncs blobs across elements. Under reduce-motion the caller passes a frozen
   * `timeSec` → a static blob.
   */
  private drawElementDots(
    g: Graphics,
    shape: SkeletonShape,
    bounds: ScreenBounds,
    timeSec: number,
    fade: number,
    params: BlobParams,
    loRgb: readonly [number, number, number],
    ghostColor: number,
  ): void {
    const spacing = SKELETON_DOT_SPACING;
    // Cull dots outside a rounded-rect corner so the field reads as a card.
    const rounded = SKELETON_RADIUS;
    // Per-element blob drift/speed (seeded) so adjacent elements look distinct.
    const { fx, fy } = blobCenterFrac(
      timeSec,
      params.phase,
      SKELETON_BLOB_DRIFT_FRAC * params.driftMul,
      SKELETON_BLOB_SPEED * params.speedMul,
    );

    // Gentle per-element ghost breathe so even dot-less pills feel alive (desynced
    // by phase). 0.78–1.0 of the base ghost alpha.
    const breathe = 0.89 + 0.11 * Math.sin(timeSec * 1.5 + params.phase);

    for (const r of this.skeletonRects(shape, bounds)) {
      if (r.width <= 0 || r.height <= 0) continue;

      // Ghost body UNDER the dots — a faint filled (rounded) rect so the skeleton
      // reads as a solid placeholder of the element, not loose dots on bare canvas.
      // Thin regions get a fully rounded "pill" so a text-line skeleton reads right.
      const ghostRadius =
        r.height < SKELETON_DOT_MIN_REGION_PX
          ? r.height / 2
          : Math.min(rounded || SKELETON_RADIUS, r.width / 2, r.height / 2);
      g.roundRect(r.x, r.y, r.width, r.height, ghostRadius);
      g.fill({ color: ghostColor, alpha: SKELETON_GHOST_ALPHA * breathe * fade });

      // `surface` is a container ghost — a FLAT neutral card body, NO dot-field.
      // The card's real fill/shadow/stroke is committed but hidden (opacity 0)
      // during the ghost phase; this flat panel stands in for it so the whole
      // page reads as uniform ghosts. Reveal restores the real card's opacity.
      if (shape === 'surface') continue;

      // Thin / short regions (text-line bars, slim elements) → clean ghost pill,
      // NO dot field (a cramped blob in a ~12px strip reads as a smudge).
      if (r.width < SKELETON_DOT_MIN_REGION_PX || r.height < SKELETON_DOT_MIN_REGION_PX) {
        continue;
      }

      // Blob center (px) within this region + its (seeded) gaussian sigma (px).
      const blobX = r.x + fx * r.width;
      const blobY = r.y + fy * r.height;
      const sigma = Math.max(
        spacing * 1.5,
        Math.min(r.width, r.height) * SKELETON_BLOB_SIGMA_FRAC * params.sigmaMul,
      );
      const sigma2 = sigma * sigma;

      const cols = Math.ceil(r.width / spacing);
      const rows = Math.ceil(r.height / spacing);
      for (let cy = 0; cy < rows; cy += 1) {
        const centerY = r.y + cy * spacing + spacing / 2;
        if (centerY > r.y + r.height) continue;
        for (let cx = 0; cx < cols; cx += 1) {
          const centerX = r.x + cx * spacing + spacing / 2;
          if (centerX > r.x + r.width) continue;
          if (rounded > 0 && this.outsideRoundedRect(centerX, centerY, r, rounded)) continue;
          const dx = centerX - blobX;
          const dy = centerY - blobY;
          const v = gaussianFalloff(dx * dx + dy * dy, sigma2);
          const radius = SKELETON_DOT_BASE_RADIUS + (SKELETON_DOT_MAX_RADIUS - SKELETON_DOT_BASE_RADIUS) * v;
          const alpha = (SKELETON_DOT_BASE_ALPHA + (SKELETON_DOT_PEAK_ALPHA - SKELETON_DOT_BASE_ALPHA) * v) * fade;
          if (alpha <= 0.001 || radius < 0.2) continue;
          g.circle(centerX, centerY, radius);
          g.fill({ color: lerpHex(loRgb, v), alpha });
        }
      }
    }
  }

  /** Per-element dot-field params seeded from the marker id (FNV-1a → mulberry32),
   *  so adjacent simultaneously-generating elements get distinct blob size / drift
   *  / speed / phase and don't read as a repeating grid. Stable per id. */
  private seededParams(id: string): BlobParams {
    let h = 0x811c9dc5;
    for (let i = 0; i < id.length; i += 1) {
      h ^= id.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    let s = h >>> 0;
    const rnd = () => {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    return {
      phase: rnd() * Math.PI * 2,
      sigmaMul: 0.75 + rnd() * 0.6, // 0.75–1.35
      driftMul: 0.8 + rnd() * 0.6, // 0.80–1.40
      speedMul: 0.7 + rnd() * 0.7, // 0.70–1.40
    };
  }

  /** Skeleton palette (baseline dot grey + ghost wash) chosen from the BACKGROUND
   *  the element sits on — a light frame gets dark dots + a dark ghost wash, a dark
   *  frame the reverse — so the skeleton reads correctly on both light and dark
   *  designs regardless of the app's own theme. */
  private skeletonPalette(id: string): {
    loRgb: readonly [number, number, number];
    ghostColor: number;
  } {
    return this.backgroundIsLight(id)
      ? { loRgb: DOT_LO_RGB_LIGHT, ghostColor: SKELETON_GHOST_COLOR_LIGHT }
      : { loRgb: DOT_LO_RGB_DARK, ghostColor: SKELETON_GHOST_COLOR_DARK };
  }

  /** Walk up the element's ancestors to the nearest opaque solid fill and decide
   *  if the background behind it is light (luminance > 0.5). Falls back to the
   *  app theme when no opaque fill is found in the chain. */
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

  /** True when a point lies outside a rounded-rect's rounded corner (used to
   *  clip the box dot-field so corners read as rounded). */
  private outsideRoundedRect(px: number, py: number, r: ScreenBounds, radius: number): boolean {
    const rad = Math.min(radius, r.width / 2, r.height / 2);
    if (rad <= 0) return false;
    // Distance into each corner zone; only the rounded corner regions can clip.
    const dxLeft = r.x + rad - px;
    const dxRight = px - (r.x + r.width - rad);
    const dyTop = r.y + rad - py;
    const dyBottom = py - (r.y + r.height - rad);
    const cx = dxLeft > 0 ? dxLeft : dxRight > 0 ? dxRight : 0;
    const cy = dyTop > 0 ? dyTop : dyBottom > 0 ? dyBottom : 0;
    return cx * cx + cy * cy > rad * rad;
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
    this.dots = null;
  }
}
