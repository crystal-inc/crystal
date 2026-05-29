// packages/renderer/src/rendering/GeneratingOverlayRenderer.ts
import { BlurFilter, Container, Graphics } from 'pixi.js';
import { getNodeWorldBounds } from '@repo/engine/geometry';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';
import {
  GENERATING_BORDER_COLOR,
  GENERATING_BORDER_WIDTH,
  SKELETON_BASE_LIGHT,
  SKELETON_BASE_DARK,
  SKELETON_RADIUS,
  SKELETON_BAR_HEIGHT,
  SKELETON_BAR_GAP,
  SKELETON_BAR_MAX,
  AURORA_COLOR,
  AURORA_BLOB_COUNT,
  AURORA_BLUR,
  AURORA_BLOB_RADIUS_FRAC,
  AURORA_DRIFT_AMP_FRAC,
  AURORA_BREATHE_RADIUS_FRAC,
} from '../config';
import {
  computeGeneratingPhase,
  skeletonBreatheAlpha,
  auroraDriftOffset,
  auroraBreatheAlpha,
  auroraBreatheRadiusSwing,
  removeFadeAlpha,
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
 *  - FRAME (existing + back-compat): a dreamy breathing PINK AURORA inside the
 *    frame's bounds (the hero AI signal) + a SUBTLE sharp pink accent border.
 *      `{ frameId, bounds }`                — legacy shape
 *      `{ kind: 'frame', id, bounds }`      — explicit shape
 *
 *  - ELEMENT (new): a CLEAN theme-aware GREY skeleton COVERING the element — a
 *    box for image-ish elements, stacked bars for text-ish ones — with a gentle
 *    opacity BREATHE. No pink. Shows while the marker exists; quick-fades out on
 *    removal.
 *      `{ kind: 'element', id, bounds?, shape: 'box' | 'bars' }`
 *      (`shape` defaults to `'box'` when absent.)
 */
type GeneratingMarker =
  | { kind: 'frame'; id: string; bounds: ScreenBounds }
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
 * malformed. Accepts the legacy `{ frameId, bounds }` shape, the explicit
 * `{ kind: 'frame', id, bounds }` shape, and the element skeleton
 * `{ kind: 'element', id, bounds?, shape }` shape. The `shape` field defaults to
 * `'box'` when absent or unrecognized (any element marker is "show skeleton").
 */
export function parseGeneratingMarker(v: unknown): GeneratingMarker | null {
  if (typeof v !== 'object' || v === null) return null;
  const m = v as Record<string, unknown>;

  // Legacy frame shape: { frameId, bounds }.
  if (typeof m.frameId === 'string') {
    return isBounds(m.bounds) ? { kind: 'frame', id: m.frameId, bounds: m.bounds } : null;
  }

  // Explicit shapes require a string id.
  if (typeof m.id !== 'string') return null;

  if (m.kind === 'frame') {
    return isBounds(m.bounds) ? { kind: 'frame', id: m.id, bounds: m.bounds } : null;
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

/**
 * One pink aurora blob inside a frame. Base position is a fraction of the frame
 * bounds; drift wanders it, breathe grows/shrinks its radius. Phases differ per
 * blob so the aurora never moves in lockstep.
 */
interface BlobSpec {
  /** Base centre as a fraction of frame width / height (0..1). */
  fx: number;
  fy: number;
  /** Drift phase offset (radians) per axis. */
  phaseX: number;
  phaseY: number;
  /** Per-blob drift period scale so blobs wander at different speeds. */
  driftScale: number;
}

/**
 * A spread of 3 base positions (upper-left, lower-right, center-ish) with
 * distinct drift phases so the blobs wander independently. If
 * `AURORA_BLOB_COUNT` is changed, we cycle through this list.
 */
const BLOB_SPECS: readonly BlobSpec[] = [
  { fx: 0.3, fy: 0.3, phaseX: 0, phaseY: 1.7, driftScale: 1.0 },
  { fx: 0.72, fy: 0.7, phaseX: 2.1, phaseY: 0.6, driftScale: 1.35 },
  { fx: 0.5, fy: 0.45, phaseX: 4.0, phaseY: 3.2, driftScale: 0.8 },
];

/**
 * Draws the AI "generation theatre" treatments over `ai/generating/{id}` keyed
 * presence markers. Two kinds:
 *
 *  - FRAME markers → a dreamy breathing PINK AURORA inside the frame bounds: a
 *    few soft pink radial blobs that drift + breathe, heavily blurred so they
 *    melt into a smooth glow, clipped to the frame. Plus a SUBTLE sharp pink
 *    accent border. The aurora is the hero AI signal.
 *  - ELEMENT markers → a CLEAN theme-aware GREY skeleton COVERING the element (a
 *    box, or stacked text bars) with a gentle opacity breathe — no pink. The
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
  /** Holds the aurora container + the base (skeletons + frame borders). */
  private root: Container | null = null;
  /** Grey skeleton bodies + frame accent borders (everything except the aurora). */
  private base: Graphics | null = null;
  /** Blurred container holding the aurora blobs (filter set ONCE). */
  private auroraContainer: Container | null = null;
  /** Pink aurora blobs, redrawn each tick (cheap — blur stays on the container). */
  private aurora: Graphics | null = null;
  /** Mask matching the union of all frame rects — clips the aurora to frames. */
  private auroraMask: Graphics | null = null;
  /** Active markers keyed by element/frame id (last writer wins per id). */
  private markers = new Map<string, GeneratingMarker>();
  /** Ids mid removal fade (skeleton/frame fading out after its marker cleared). */
  private removing = new Map<string, RemovingState>();
  private elapsedMs = 0;
  private hasDrawn = false;
  private offKeyed: (() => void) | null = null;

  /** Single gate so OS reduce-motion can suppress animation. When false, the
   *  aurora renders as a single static soft glow, the border is static, and the
   *  skeleton shows its grey base with no breathe. */
  private animationsEnabled = true;

  init(context: EngineContext): void {
    super.init(context);
    this.root = new Container();
    this.root.interactive = false;

    // Aurora goes BEHIND the base so the subtle border + grey skeletons read on
    // top. Its own container carries the blur filter (set once) + a mask.
    this.auroraContainer = new Container();
    this.auroraContainer.interactive = false;
    this.aurora = new Graphics();
    this.aurora.interactive = false;
    this.auroraMask = new Graphics();
    this.auroraMask.interactive = false;
    this.auroraContainer.addChild(this.aurora);
    this.auroraContainer.addChild(this.auroraMask);
    this.auroraContainer.mask = this.auroraMask;
    // Heavy blur, created ONCE and reused — only the blob Graphics are redrawn
    // each tick. quality scales with strength (same heuristic as shape effects).
    const blurQuality = Math.min(8, Math.max(2, Math.ceil(AURORA_BLUR / 8)));
    const blur = new BlurFilter({ strength: AURORA_BLUR, quality: blurQuality });
    blur.padding = AURORA_BLUR * 2;
    this.auroraContainer.filters = [blur];

    this.base = new Graphics();
    this.base.interactive = false;

    this.root.addChild(this.auroraContainer);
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
    if (!this.base) return;

    if (this.markers.size === 0 && this.removing.size === 0) {
      // Idle: clear once, don't re-arm animation.
      if (this.hasDrawn) {
        this.base.clear();
        this.aurora?.clear();
        this.auroraMask?.clear();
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

  /** Resolve an element's screen bounds: prefer LIVE scene bounds (tracks
   *  auto-layout reflow), fall back to the payload bounds. */
  private elementScreenBounds(
    marker: Extract<GeneratingMarker, { kind: 'element' }>,
  ): ScreenBounds | null {
    const { x: vpX, y: vpY, scale } = this.context.state.getViewport();
    const graph = this.context.state.getGraph();
    if (graph.getNode(marker.id)) {
      const w = getNodeWorldBounds(graph, marker.id);
      return {
        x: w.x * scale + vpX,
        y: w.y * scale + vpY,
        width: w.width * scale,
        height: w.height * scale,
      };
    }
    if (marker.bounds) {
      const b = marker.bounds;
      return { x: b.x * scale + vpX, y: b.y * scale + vpY, width: b.width * scale, height: b.height * scale };
    }
    return null;
  }

  /** Frame bounds in screen space (world → screen via the viewport). */
  private frameScreenBounds(b: ScreenBounds, scale: number, vpX: number, vpY: number): ScreenBounds {
    return { x: b.x * scale + vpX, y: b.y * scale + vpY, width: b.width * scale, height: b.height * scale };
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
    const aurora = this.aurora;
    const mask = this.auroraMask;
    if (!base || !aurora || !mask) return;
    base.clear();
    aurora.clear();
    mask.clear();
    this.hasDrawn = true;

    const { x: vpX, y: vpY, scale } = this.context.state.getViewport();
    const phase = this.animationsEnabled
      ? computeGeneratingPhase(this.elapsedMs)
      : { borderAlpha: 1 };

    const greyBase =
      this.context.state.getTheme().theme === 'dark' ? SKELETON_BASE_DARK : SKELETON_BASE_LIGHT;
    const skeletonAlpha = this.animationsEnabled ? skeletonBreatheAlpha(this.elapsedMs) : 1;

    for (const marker of this.markers.values()) {
      if (marker.kind === 'frame') {
        const fb = this.frameScreenBounds(marker.bounds, scale, vpX, vpY);
        this.drawAurora(aurora, mask, fb, 1);
        this.drawFrameBorder(base, fb, phase.borderAlpha);
        continue;
      }
      const bounds = this.elementScreenBounds(marker);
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
        const fb = this.frameScreenBounds(rem.marker.bounds, scale, vpX, vpY);
        this.drawAurora(aurora, mask, fb, fade);
        this.drawFrameBorder(base, fb, phase.borderAlpha * fade);
        continue;
      }
      const bounds = this.elementScreenBounds(rem.marker);
      if (!bounds) {
        this.removing.delete(id);
        continue;
      }
      this.drawSkeleton(base, rem.marker.shape, bounds, greyBase, skeletonAlpha * fade);
    }
  }

  /**
   * Dreamy pink aurora INSIDE a frame: a few soft pink radial blobs that drift +
   * breathe. Drawn onto the shared `aurora` Graphics (one heavy BlurFilter on the
   * parent container melts them into a smooth glow); `mask` accumulates the frame
   * rects so the glow stays inside the frame. Reduce-motion → static blobs.
   */
  private drawAurora(aurora: Graphics, mask: Graphics, b: ScreenBounds, fade: number): void {
    // Mask: this frame's rect (union across all frames builds up on `mask`).
    mask.rect(b.x, b.y, b.width, b.height);
    mask.fill({ color: 0xffffff });

    const minDim = Math.min(b.width, b.height);
    if (minDim <= 0) return;
    const baseR = minDim * AURORA_BLOB_RADIUS_FRAC;
    const driftAmp = minDim * AURORA_DRIFT_AMP_FRAC;

    const anim = this.animationsEnabled;
    const globalAlpha = (anim ? auroraBreatheAlpha(this.elapsedMs) : auroraBreatheAlpha(0)) * fade;
    const radiusSwing = anim ? auroraBreatheRadiusSwing(this.elapsedMs) : 0;
    const r = baseR * (1 + radiusSwing * AURORA_BREATHE_RADIUS_FRAC);

    const count = Math.max(1, AURORA_BLOB_COUNT);
    for (let i = 0; i < count; i += 1) {
      const spec = BLOB_SPECS[i % BLOB_SPECS.length] ?? BLOB_SPECS[0]!;
      const dx = anim ? auroraDriftOffset(this.elapsedMs, spec.phaseX, spec.driftScale) * driftAmp : 0;
      const dy = anim ? auroraDriftOffset(this.elapsedMs, spec.phaseY, spec.driftScale) * driftAmp : 0;
      const cx = b.x + b.width * spec.fx + dx;
      const cy = b.y + b.height * spec.fy + dy;
      aurora.circle(cx, cy, r);
      aurora.fill({ color: AURORA_COLOR, alpha: globalAlpha });
    }
  }

  /** SUBTLE sharp-cornered pink accent border around a generating frame (the
   *  aurora is the hero; the border is a quiet delineation). */
  private drawFrameBorder(g: Graphics, b: ScreenBounds, borderAlpha: number): void {
    g.rect(b.x, b.y, b.width, b.height);
    g.stroke({ width: GENERATING_BORDER_WIDTH, color: GENERATING_BORDER_COLOR, alpha: borderAlpha });
  }

  /**
   * Clean skeleton loader: theme-aware GREY base shape(s) at the breathe alpha.
   * No pink — the grey + gentle opacity breathe carry the "loading" read.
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
    if (this.auroraContainer) {
      this.auroraContainer.mask = null;
      this.auroraContainer.filters = [];
    }
    this.root?.destroy({ children: true });
    this.root = null;
    this.base = null;
    this.auroraContainer = null;
    this.aurora = null;
    this.auroraMask = null;
  }
}
