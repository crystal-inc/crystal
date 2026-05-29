// packages/renderer/src/rendering/GeneratingOverlayRenderer.ts
import { Container, Graphics } from 'pixi.js';
import { getNodeWorldBounds } from '@repo/engine/geometry';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';
import {
  AI_PINK,
  GENERATING_BORDER_COLOR,
  GENERATING_BORDER_WIDTH,
  SKELETON_BASE_LIGHT,
  SKELETON_BASE_DARK,
  SKELETON_RADIUS,
  SKELETON_BAR_HEIGHT,
  SKELETON_BAR_GAP,
  SKELETON_BAR_MAX,
  HALFTONE_SPACING,
  HALFTONE_COLOR_LO,
  HALFTONE_MAX_RADIUS_FRAC,
  HALFTONE_INTENSITY,
} from '../config';
import {
  computeGeneratingPhase,
  skeletonBreatheAlpha,
  removeFadeAlpha,
  halftoneWave,
} from './generatingOverlayPhase';

/**
 * Marker key prefix written by the AI agent producer (`@repo/ai`) on run start.
 * Full key shape: `ai/generating/{id}`. The renderer is producer-agnostic
 * — it only knows the prefix + the payload shape it parses below.
 */
const GENERATING_KEY_PATTERN = 'ai/generating/*';

type ScreenBounds = { x: number; y: number; width: number; height: number };

/** Element skeleton shape hint — drives the grey placeholder geometry. */
export type SkeletonShape = 'box' | 'bars';

/**
 * The two marker shapes the overlay accepts, parsed defensively (the renderer
 * must NOT import `@repo/ai`):
 *
 *  - FRAME (existing + back-compat): a flowing grey↔pink HALFTONE DOT-WAVE
 *    filling the frame's bounds (the hero AI signal) + a SUBTLE sharp pink
 *    accent border. Frame `bounds` is OPTIONAL — the renderer live-looks-up the
 *    frame's bounds by id from the scene (so the marker can be written before
 *    the renderer has settled the committed frame); `bounds` is a fallback.
 *      `{ frameId, bounds? }`               — legacy shape
 *      `{ kind: 'frame', id, bounds? }`     — explicit shape
 *
 *  - ELEMENT (new): a CLEAN theme-aware GREY skeleton COVERING the element — a
 *    box for image-ish elements, stacked bars for text-ish ones — with a gentle
 *    opacity BREATHE. No halftone. Shows while the marker exists; quick-fades
 *    out on removal.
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
    const shape: SkeletonShape = m.shape === 'bars' ? 'bars' : 'box';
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

/** Channels of a 0xRRGGBB int — used by the dot-grid grey→pink colour lerp. */
function channels(hex: number): [number, number, number] {
  return [(hex >> 16) & 0xff, (hex >> 8) & 0xff, hex & 0xff];
}
const HALFTONE_LO_RGB = channels(HALFTONE_COLOR_LO);
const HALFTONE_HI_RGB = channels(AI_PINK);

/** Lerp two 0xRRGGBB colours by t∈[0,1], back to a 0xRRGGBB int. */
function lerpHex(t: number): number {
  const r = Math.round(HALFTONE_LO_RGB[0] + (HALFTONE_HI_RGB[0] - HALFTONE_LO_RGB[0]) * t);
  const g = Math.round(HALFTONE_LO_RGB[1] + (HALFTONE_HI_RGB[1] - HALFTONE_LO_RGB[1]) * t);
  const b = Math.round(HALFTONE_LO_RGB[2] + (HALFTONE_HI_RGB[2] - HALFTONE_LO_RGB[2]) * t);
  return (r << 16) | (g << 8) | b;
}

/**
 * Draws the AI "generation theatre" treatments over `ai/generating/{id}` keyed
 * presence markers. Two kinds:
 *
 *  - FRAME markers → a flowing grey↔pink HALFTONE DOT-WAVE filling the frame
 *    bounds: a grid of plain `Graphics` dots whose radius + colour + alpha flow
 *    on an animated wave (`halftoneWave` — low wave → small dim grey, high wave
 *    → large pink), redrawn each tick + clipped to the frame bounds. Plus a
 *    SUBTLE sharp pink accent border. The halftone is the hero AI signal. The
 *    frame's bounds are looked up LIVE from the scene by id so the dot-grid
 *    tracks the committed frame, falling back to payload bounds.
 *  - ELEMENT markers → a CLEAN theme-aware GREY skeleton COVERING the element (a
 *    box, or stacked text bars) with a gentle opacity breathe — no halftone. The
 *    skeleton shows while the marker exists and quick-fades out on removal.
 *    Element bounds are looked up LIVE from the scene by id so the skeleton
 *    TRACKS auto-layout reflow, falling back to payload bounds.
 *
 * Lives on the UI (screen-space) layer and animates from the `tick(deltaMs)`
 * hook, re-arming `requestAnimation` every frame while any marker (or in-flight
 * removal fade) exists so idle scenes stay cheap.
 */
export class GeneratingOverlayRenderer extends BaseRenderer {
  readonly name = 'generatingOverlay';
  /** Root holding the dot-grid (behind) + the base (skeletons + frame borders). */
  private root: Container | null = null;
  /** Graphics holding the per-frame halftone dot-grid (drawn each tick). */
  private dots: Graphics | null = null;
  /** Grey skeleton bodies + frame accent borders (everything except dots). */
  private base: Graphics | null = null;
  /** Active markers keyed by element/frame id (last writer wins per id). */
  private markers = new Map<string, GeneratingMarker>();
  /** Ids mid removal fade (skeleton/frame fading out after its marker cleared). */
  private removing = new Map<string, RemovingState>();
  private elapsedMs = 0;
  private hasDrawn = false;
  private offKeyed: (() => void) | null = null;

  /** Single gate so OS reduce-motion can suppress animation. When false, the
   *  dot-grid renders as a static field (time frozen), the border is static,
   *  and the skeleton shows its grey base with no breathe. */
  private animationsEnabled = true;

  init(context: EngineContext): void {
    super.init(context);
    this.root = new Container();
    this.root.interactive = false;

    // Dots go BEHIND the base so the subtle border + grey skeletons read on top.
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

  /** The grey skeleton-body rects for a shape, within the given screen bounds.
   *  - 'box'  → a single rect filling the bounds.
   *  - 'bars' → 2–3 stacked horizontal bars (text-line placeholders). */
  private skeletonRects(shape: SkeletonShape, b: ScreenBounds): ScreenBounds[] {
    if (shape === 'box') return [b];

    const rects: ScreenBounds[] = [];
    const barH = SKELETON_BAR_HEIGHT;
    const gap = SKELETON_BAR_GAP;
    // How many bars fit (cap at SKELETON_BAR_MAX, min 1).
    const fit = Math.floor((b.height + gap) / (barH + gap));
    const count = Math.max(1, Math.min(SKELETON_BAR_MAX, fit));
    const totalH = count * barH + (count - 1) * gap;
    const startY = b.y + Math.max(0, (b.height - totalH) / 2);
    // Last bar is shorter (~70%) so it reads as a text paragraph; others full-ish.
    for (let i = 0; i < count; i += 1) {
      const widthFrac = i === count - 1 && count > 1 ? 0.7 : 1;
      rects.push({ x: b.x, y: startY + i * (barH + gap), width: b.width * widthFrac, height: barH });
    }
    return rects;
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
    // Wave clock: seconds while animating, frozen at 0 under reduce-motion.
    const timeSec = this.animationsEnabled ? this.elapsedMs / 1000 : 0;

    const greyBase =
      this.context.state.getTheme().theme === 'dark' ? SKELETON_BASE_DARK : SKELETON_BASE_LIGHT;
    const skeletonAlpha = this.animationsEnabled ? skeletonBreatheAlpha(this.elapsedMs) : 1;

    for (const marker of this.markers.values()) {
      if (marker.kind === 'frame') {
        const fb = this.nodeScreenBounds(marker.id, marker.bounds);
        if (!fb) continue;
        this.drawHalftone(dots, fb, timeSec, 1);
        this.drawFrameBorder(base, fb, phase.borderAlpha);
        continue;
      }
      const bounds = this.nodeScreenBounds(marker.id, marker.bounds);
      if (!bounds) continue;
      this.drawSkeleton(base, marker.shape, bounds, greyBase, skeletonAlpha);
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
        this.drawHalftone(dots, fb, timeSec, fade);
        this.drawFrameBorder(base, fb, phase.borderAlpha * fade);
        continue;
      }
      const bounds = this.nodeScreenBounds(rem.marker.id, rem.marker.bounds);
      if (!bounds) {
        this.removing.delete(id);
        continue;
      }
      this.drawSkeleton(base, rem.marker.shape, bounds, greyBase, skeletonAlpha * fade);
    }
  }

  /**
   * Flowing grey↔pink HALFTONE DOT-WAVE inside a frame, drawn with plain
   * `Graphics` (one circle per grid cell). For each cell the JS `halftoneWave`
   * gives `w` ∈ [0,1]: dot radius = `maxR * w`, colour = lerp(grey→pink, w),
   * alpha = `w * intensity * fade`. The grid is clipped to the frame bounds
   * (cells outside are skipped). Redrawn every tick (caller cleared the
   * Graphics). Under reduce-motion the caller passes a frozen `timeSec`.
   *
   * Perf: ~3700 dots for a full-screen frame at HALFTONE_SPACING — acceptable
   * for the single generating frame the agent produces at a time.
   */
  private drawHalftone(g: Graphics, b: ScreenBounds, timeSec: number, fade: number): void {
    if (b.width <= 0 || b.height <= 0) return;
    const spacing = HALFTONE_SPACING;
    const maxR = spacing * HALFTONE_MAX_RADIUS_FRAC;
    const cols = Math.ceil(b.width / spacing);
    const rows = Math.ceil(b.height / spacing);
    for (let cy = 0; cy < rows; cy += 1) {
      // Cell-centre y; skip cells whose centre falls outside the bounds.
      const centerY = b.y + cy * spacing + spacing / 2;
      if (centerY > b.y + b.height) continue;
      for (let cx = 0; cx < cols; cx += 1) {
        const centerX = b.x + cx * spacing + spacing / 2;
        if (centerX > b.x + b.width) continue;
        const w = halftoneWave(cx, cy, timeSec);
        const radius = maxR * w;
        if (radius < 0.25) continue; // trough dots are invisible — skip the draw
        const alpha = w * HALFTONE_INTENSITY * fade;
        if (alpha <= 0.001) continue;
        g.circle(centerX, centerY, radius);
        g.fill({ color: lerpHex(w), alpha });
      }
    }
  }

  /** SUBTLE sharp-cornered pink accent border around a generating frame (the
   *  halftone is the hero; the border is a quiet delineation). */
  private drawFrameBorder(g: Graphics, b: ScreenBounds, borderAlpha: number): void {
    g.rect(b.x, b.y, b.width, b.height);
    g.stroke({ width: GENERATING_BORDER_WIDTH, color: GENERATING_BORDER_COLOR, alpha: borderAlpha });
  }

  /**
   * Clean skeleton loader: theme-aware GREY base shape(s) at the breathe alpha.
   * No halftone — the grey + gentle opacity breathe carry the "loading" read.
   */
  private drawSkeleton(
    g: Graphics,
    shape: SkeletonShape,
    bounds: ScreenBounds,
    greyBase: number,
    alpha: number,
  ): void {
    for (const r of this.skeletonRects(shape, bounds)) {
      g.roundRect(r.x, r.y, r.width, r.height, SKELETON_RADIUS);
      g.fill({ color: greyBase, alpha });
    }
  }

  destroy(): void {
    this.offKeyed?.();
    this.offKeyed = null;
    this.markers.clear();
    this.removing.clear();
    this.root?.destroy({ children: true });
    this.root = null;
    this.base = null;
    this.dots = null;
  }
}
