// packages/renderer/src/rendering/GeneratingOverlayRenderer.ts
import { Container, Graphics } from 'pixi.js';
import { getNodeWorldBounds } from '@repo/engine/geometry';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';
import {
  GENERATING_BORDER_COLOR,
  GENERATING_BORDER_WIDTH,
  GENERATING_SHIMMER_COLOR,
  GENERATING_SHIMMER_ALPHA,
  SKELETON_BASE_LIGHT,
  SKELETON_BASE_DARK,
  SKELETON_RADIUS,
  SKELETON_SWEEP_WIDTH_FRAC,
  SKELETON_SWEEP_MIN_WIDTH,
  SKELETON_SWEEP_ALPHA,
  SKELETON_SWEEP_STRIPS,
  SKELETON_SWEEP_SLANT_FRAC,
  SKELETON_BAR_HEIGHT,
  SKELETON_BAR_GAP,
  SKELETON_BAR_MAX,
} from '../config';
import { computeGeneratingPhase, sweepBandX, removeFadeAlpha } from './generatingOverlayPhase';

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
 *  - FRAME (existing + back-compat): a pulsing pink SHARP-cornered border + light
 *    shimmer over a ghost frame. Does NOT cover the frame's content.
 *      `{ frameId, bounds }`                — legacy shape
 *      `{ kind: 'frame', id, bounds }`      — explicit shape
 *
 *  - ELEMENT (new): a classic skeleton loader COVERING the element — a neutral
 *    grey base shape (a box, or stacked text bars) with a pink shimmer band that
 *    sweeps across right→left. Shows while the marker exists; quick-fades out on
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
 * `{ kind: 'frame', id, bounds }` shape, and the new element skeleton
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
 * Draws the AI "generation theatre" treatments over `ai/generating/{id}` keyed
 * presence markers. Two kinds:
 *
 *  - FRAME markers → a pulsing pink SHARP-cornered border + low-alpha scrolling
 *    shimmer over a ghost frame (does not cover content).
 *  - ELEMENT markers → a classic skeleton loader COVERING the element: a neutral
 *    theme-aware GREY base shape (a box for image-ish elements, stacked bars for
 *    text-ish ones) with a pink shimmer band that SWEEPS right→left in a loop.
 *    The skeleton shows while the marker exists and quick-fades out on removal —
 *    the driver swaps the placeholder node for the real one, so there's no
 *    settle/cross-fade phase. Element bounds are looked up LIVE from the scene by
 *    id so the skeleton TRACKS auto-layout reflow, falling back to payload bounds.
 *
 * Lives on the UI (screen-space) layer and animates from the `tick(deltaMs)`
 * hook, re-arming `requestAnimation` every frame while any marker (or in-flight
 * removal fade) exists so idle scenes stay cheap.
 */
export class GeneratingOverlayRenderer extends BaseRenderer {
  readonly name = 'generatingOverlay';
  /** Holds the base/border graphics + the masked sweep layer. */
  private root: Container | null = null;
  /** Grey skeleton bodies + frame borders (everything except the sweep band). */
  private base: Graphics | null = null;
  /** The pink shimmer sweep band (clipped to the skeleton geometry by `sweepMask`). */
  private sweep: Graphics | null = null;
  /** Mask graphics matching the union of all skeleton shapes — clips the sweep. */
  private sweepMask: Graphics | null = null;
  /** Active markers keyed by element/frame id (last writer wins per id). */
  private markers = new Map<string, GeneratingMarker>();
  /** Ids mid removal fade (skeleton fading out after its marker cleared). */
  private removing = new Map<string, RemovingState>();
  private elapsedMs = 0;
  private hasDrawn = false;
  private offKeyed: (() => void) | null = null;

  /** Single gate so OS reduce-motion can suppress animation. When false, the
   *  border renders static at max alpha and the skeleton shows its grey base
   *  with no sweep. */
  private animationsEnabled = true;

  init(context: EngineContext): void {
    super.init(context);
    this.root = new Container();
    this.root.interactive = false;
    this.base = new Graphics();
    this.base.interactive = false;
    this.sweep = new Graphics();
    this.sweep.interactive = false;
    this.sweepMask = new Graphics();
    this.sweepMask.interactive = false;
    // Mask must be in the display tree to take effect.
    this.sweep.mask = this.sweepMask;
    this.root.addChild(this.base);
    this.root.addChild(this.sweep);
    this.root.addChild(this.sweepMask);
    context.layers.ui.addChild(this.root);

    this.offKeyed = context.presence.subscribeKeyed(
      GENERATING_KEY_PATTERN,
      (_userId, key, value) => {
        const id = this.idFromKey(key);
        if (value == null) {
          // Marker cleared. Element markers quick-fade out; frames just drop.
          this.beginRemoveOrDrop(id);
        } else {
          const marker = parseGeneratingMarker(value);
          if (!marker) return; // ignore malformed pushes (don't nuke a live skeleton)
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
   * Marker removed for `id`. Element markers quick-fade out (we keep the last
   * marker snapshot so we still have its shape + bounds); frames drop instantly.
   */
  private beginRemoveOrDrop(id: string): void {
    const existing = this.markers.get(id);
    this.markers.delete(id);
    if (existing?.kind === 'element' && !this.removing.has(id)) {
      this.removing.set(id, { removeStartMs: this.elapsedMs, marker: existing });
    } else if (existing?.kind !== 'element') {
      this.removing.delete(id);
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
        this.sweep?.clear();
        this.sweepMask?.clear();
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
    const sweep = this.sweep;
    const mask = this.sweepMask;
    if (!base || !sweep || !mask) return;
    base.clear();
    sweep.clear();
    mask.clear();
    this.hasDrawn = true;

    const { x: vpX, y: vpY, scale } = this.context.state.getViewport();
    const phase = this.animationsEnabled
      ? computeGeneratingPhase(this.elapsedMs)
      : { borderAlpha: 1, shimmerOffset: 0 };

    // Shimmer alpha multiplier for the FRAME wash — breathes with the offset.
    const shimmerPulse = this.animationsEnabled
      ? 0.5 + 0.5 * Math.sin(phase.shimmerOffset * Math.PI * 2)
      : 1;

    const greyBase =
      this.context.state.getTheme().theme === 'dark' ? SKELETON_BASE_DARK : SKELETON_BASE_LIGHT;

    for (const marker of this.markers.values()) {
      if (marker.kind === 'frame') {
        this.drawFrame(base, marker.bounds, scale, vpX, vpY, phase.borderAlpha, shimmerPulse);
        continue;
      }
      const bounds = this.elementScreenBounds(marker);
      if (!bounds) continue;
      this.drawSkeleton(base, sweep, mask, marker.shape, bounds, greyBase, phase.shimmerOffset, 1);
    }

    // In-flight removal fades — keep drawing each element skeleton, fading out.
    for (const [id, rem] of this.removing) {
      const fade = removeFadeAlpha(this.elapsedMs - rem.removeStartMs);
      if (fade <= 0) {
        this.removing.delete(id);
        continue;
      }
      if (rem.marker.kind !== 'element') {
        this.removing.delete(id);
        continue;
      }
      const bounds = this.elementScreenBounds(rem.marker);
      if (!bounds) {
        this.removing.delete(id);
        continue;
      }
      this.drawSkeleton(base, sweep, mask, rem.marker.shape, bounds, greyBase, phase.shimmerOffset, fade);
    }
  }

  /** Pink SHARP-cornered border + low-alpha shimmer wash over a ghost frame. */
  private drawFrame(
    g: Graphics,
    b: ScreenBounds,
    scale: number,
    vpX: number,
    vpY: number,
    borderAlpha: number,
    shimmerPulse: number,
  ): void {
    const sx = b.x * scale + vpX;
    const sy = b.y * scale + vpY;
    const sw = b.width * scale;
    const sh = b.height * scale;

    // Low-alpha pink shimmer wash (does NOT cover content). Sharp corners.
    g.rect(sx, sy, sw, sh);
    g.fill({ color: GENERATING_SHIMMER_COLOR, alpha: GENERATING_SHIMMER_ALPHA * shimmerPulse });

    // Pulsing pink border — corner radius 0 (sharp), matching the frame.
    g.rect(sx, sy, sw, sh);
    g.stroke({ width: GENERATING_BORDER_WIDTH, color: GENERATING_BORDER_COLOR, alpha: borderAlpha });
  }

  /**
   * Classic skeleton loader: grey base shape(s) + a diagonal pink shimmer band
   * that sweeps right→left. The grey bodies go on `g`; the sweep band goes on
   * `sweep` (clipped to the union of bodies via `mask`).
   */
  private drawSkeleton(
    g: Graphics,
    sweep: Graphics,
    mask: Graphics,
    shape: SkeletonShape,
    bounds: ScreenBounds,
    greyBase: number,
    shimmerOffset: number,
    fade: number,
  ): void {
    const rects = this.skeletonRects(shape, bounds);

    // Grey base bodies.
    for (const r of rects) {
      g.roundRect(r.x, r.y, r.width, r.height, SKELETON_RADIUS);
      g.fill({ color: greyBase, alpha: fade });
    }

    if (!this.animationsEnabled) return; // static grey skeleton, no sweep.

    // Mask = union of the body rects, so the sweep band only paints inside them.
    for (const r of rects) {
      mask.roundRect(r.x, r.y, r.width, r.height, SKELETON_RADIUS);
      mask.fill({ color: 0xffffff });
    }

    // SOFT, thin diagonal pink highlight that sweeps right→left over the WHOLE
    // bounds. We fake a feathered "transparent → pink → transparent" gradient by
    // stacking N slanted sub-strips across the band width, each with a triangular
    // alpha falloff (0 at the edges, peak in the centre). All strips are clipped
    // to the bodies by the mask, so the result reads as a narrow moving shimmer.
    const bandW = Math.max(SKELETON_SWEEP_MIN_WIDTH, bounds.width * SKELETON_SWEEP_WIDTH_FRAC);
    const bandLeft = sweepBandX(bounds.x, bounds.width, bandW, shimmerOffset);
    const top = bounds.y;
    const bottom = bounds.y + bounds.height;
    // Moderate diagonal: slant grows with width but is clamped to the height so
    // very wide boxes don't get a near-vertical band, and tall boxes don't tip
    // past 45°. Floor at 1px so the math stays well-defined for zero-height bars.
    const slant = Math.max(
      1,
      Math.min(bounds.height, bounds.width * SKELETON_SWEEP_SLANT_FRAC),
    );

    const strips = Math.max(1, SKELETON_SWEEP_STRIPS);
    const stripW = bandW / strips;
    for (let i = 0; i < strips; i += 1) {
      // Triangular falloff: centre strip(s) at peak alpha, edges → ~0.
      const center = (strips - 1) / 2;
      const falloff = center === 0 ? 1 : 1 - Math.abs(i - center) / (center + 1);
      const alpha = SKELETON_SWEEP_ALPHA * falloff * fade;
      if (alpha <= 0) continue;
      const x0 = bandLeft + i * stripW;
      // Each sub-strip is a thin slanted parallelogram (top edge shifted by slant).
      sweep.poly([
        x0 + slant, top,
        x0 + slant + stripW, top,
        x0 + stripW, bottom,
        x0, bottom,
      ]);
      sweep.fill({ color: GENERATING_SHIMMER_COLOR, alpha });
    }
  }

  destroy(): void {
    this.offKeyed?.();
    this.offKeyed = null;
    this.markers.clear();
    this.removing.clear();
    if (this.sweep) this.sweep.mask = null;
    this.root?.destroy({ children: true });
    this.root = null;
    this.base = null;
    this.sweep = null;
    this.sweepMask = null;
  }
}
