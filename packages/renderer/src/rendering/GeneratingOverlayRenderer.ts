// packages/renderer/src/rendering/GeneratingOverlayRenderer.ts
import { Graphics } from 'pixi.js';
import { getNodeWorldBounds } from '@repo/engine/geometry';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';
import {
  GENERATING_BORDER_COLOR,
  GENERATING_BORDER_WIDTH,
  GENERATING_BORDER_RADIUS,
  GENERATING_SHIMMER_COLOR,
  GENERATING_SHIMMER_ALPHA,
  GENERATING_SKELETON_ALPHA,
  GENERATING_SETTLE_MS,
} from '../config';
import { computeGeneratingPhase, settleAlpha } from './generatingOverlayPhase';

/**
 * Marker key prefix written by the AI agent producer (`@repo/ai`) on run start.
 * Full key shape: `ai/generating/{id}`. The renderer is producer-agnostic
 * — it only knows the prefix + the payload shape it parses below.
 */
const GENERATING_KEY_PATTERN = 'ai/generating/*';

type ScreenBounds = { x: number; y: number; width: number; height: number };

/**
 * The two marker shapes the overlay accepts, parsed defensively (the renderer
 * must NOT import `@repo/ai`):
 *
 *  - FRAME (existing + back-compat): a pulsing pink border + light shimmer over
 *    a ghost frame. Does NOT cover the frame's content.
 *      `{ frameId, bounds }`                — legacy shape
 *      `{ kind: 'frame', id, bounds }`      — explicit shape
 *
 *  - ELEMENT (new): an opaque pink skeleton COVERING the element, which fades
 *    out (cross-fade morph) on `phase: 'settling'` or marker removal.
 *      `{ kind: 'element', id, bounds?, phase: 'skeleton' | 'settling' }`
 */
type GeneratingMarker =
  | { kind: 'frame'; id: string; bounds: ScreenBounds }
  | { kind: 'element'; id: string; bounds?: ScreenBounds; phase: 'skeleton' | 'settling' };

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
 * `{ kind: 'frame', id, bounds }` shape, and the new
 * `{ kind: 'element', id, bounds?, phase }` shape.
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
    if (m.phase !== 'skeleton' && m.phase !== 'settling') return null;
    const bounds = isBounds(m.bounds) ? m.bounds : undefined;
    return { kind: 'element', id: m.id, bounds, phase: m.phase };
  }

  return null;
}

/** Per-element settle (cross-fade) tracking — set when a skeleton begins fading. */
interface SettleState {
  /** elapsedMs value at which the fade began. */
  settleStartMs: number;
}

/**
 * Draws the AI "generation theatre" treatments over `ai/generating/{id}` keyed
 * presence markers. Two kinds:
 *
 *  - FRAME markers → a pulsing pink border + low-alpha scrolling shimmer over a
 *    ghost frame (does not cover content).
 *  - ELEMENT markers → an opaque pink rounded-rect skeleton COVERING the element
 *    (the committed node renders underneath, so the skeleton hides it). When the
 *    element settles — phase `'settling'` or the marker is removed outright — the
 *    skeleton fades 1→0 over `GENERATING_SETTLE_MS`, cross-fading into the real
 *    element. Element bounds are looked up LIVE from the scene by id so the
 *    skeleton TRACKS auto-layout reflow, falling back to the payload `bounds`.
 *
 * Lives on the UI (screen-space) layer and animates from the `tick(deltaMs)`
 * hook, re-arming `requestAnimation` every frame while any marker (or in-flight
 * settle) exists so idle scenes stay cheap.
 */
export class GeneratingOverlayRenderer extends BaseRenderer {
  readonly name = 'generatingOverlay';
  private graphics: Graphics | null = null;
  /** Active markers keyed by element/frame id (last writer wins per id). */
  private markers = new Map<string, GeneratingMarker>();
  /** Element ids mid cross-fade (skeleton fading out into the real node). */
  private settling = new Map<string, SettleState>();
  private elapsedMs = 0;
  private hasDrawn = false;
  private offKeyed: (() => void) | null = null;

  /** Single gate so OS reduce-motion can suppress animation. When false, the
   *  border renders static at max alpha and the skeleton is static full (no
   *  shimmer); settle still fades. */
  private animationsEnabled = true;

  init(context: EngineContext): void {
    super.init(context);
    this.graphics = new Graphics();
    this.graphics.interactive = false;
    context.layers.ui.addChild(this.graphics);

    this.offKeyed = context.presence.subscribeKeyed(
      GENERATING_KEY_PATTERN,
      (_userId, key, value) => {
        const id = this.idFromKey(key);
        if (value == null) {
          // Marker cleared. Element markers quick-fade rather than hard-pop;
          // frame markers (and unknown ids) just drop.
          this.beginSettleOrDrop(id);
        } else {
          const marker = parseGeneratingMarker(value);
          if (!marker) return; // ignore malformed pushes (don't nuke a live skeleton)
          if (marker.kind === 'element' && marker.phase === 'settling') {
            this.markers.set(marker.id, marker);
            this.beginSettle(marker.id);
          } else {
            this.markers.set(marker.id, marker);
            // A fresh non-settling marker for this id cancels any prior fade.
            this.settling.delete(marker.id);
          }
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

  /** Mark an element id as settling (start its fade), if not already. */
  private beginSettle(id: string): void {
    if (!this.settling.has(id)) {
      this.settling.set(id, { settleStartMs: this.elapsedMs });
    }
  }

  /**
   * Marker removed for `id`. If it's an element we keep its last bounds and
   * fade it out (quick cross-fade, never a hard pop). Frame markers just drop.
   */
  private beginSettleOrDrop(id: string): void {
    const existing = this.markers.get(id);
    if (existing?.kind === 'element') {
      // Keep the marker around (so we still have bounds) but force-fade it.
      this.markers.set(id, { ...existing, phase: 'settling' });
      this.beginSettle(id);
    } else {
      this.markers.delete(id);
      this.settling.delete(id);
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
    if (!this.graphics) return;

    if (this.markers.size === 0) {
      // Idle: clear once, don't re-arm animation.
      if (this.hasDrawn) {
        this.graphics.clear();
        this.hasDrawn = false;
        this.context.requestRender();
      }
      this.elapsedMs = 0;
      this.settling.clear();
      return;
    }

    // Advance the clock even when reduce-motion is on so settle fades progress.
    this.elapsedMs += deltaMs;
    this.draw();
    // Keep the rAF loop warm for the next frame while anything is generating.
    this.context.requestAnimation();
  }

  /** Resolve an element's screen bounds: prefer LIVE scene bounds (tracks
   *  auto-layout reflow), fall back to the payload bounds. */
  private elementScreenBounds(marker: Extract<GeneratingMarker, { kind: 'element' }>): ScreenBounds | null {
    const { x: vpX, y: vpY, scale } = this.context.state.getViewport();
    const graph = this.context.state.getGraph();
    if (graph.getNode(marker.id)) {
      const w = getNodeWorldBounds(graph, marker.id);
      return { x: w.x * scale + vpX, y: w.y * scale + vpY, width: w.width * scale, height: w.height * scale };
    }
    if (marker.bounds) {
      const b = marker.bounds;
      return { x: b.x * scale + vpX, y: b.y * scale + vpY, width: b.width * scale, height: b.height * scale };
    }
    return null;
  }

  private draw(): void {
    const g = this.graphics;
    if (!g) return;
    g.clear();
    this.hasDrawn = true;

    const { x: vpX, y: vpY, scale } = this.context.state.getViewport();
    const phase = this.animationsEnabled
      ? computeGeneratingPhase(this.elapsedMs)
      : { borderAlpha: 1, shimmerOffset: 0 };
    const radius = GENERATING_BORDER_RADIUS;

    // Shimmer alpha multiplier — breathes with the scroll offset (a full
    // tiling-gradient sprite is overkill; this reads as "working").
    const shimmerPulse = this.animationsEnabled
      ? 0.5 + 0.5 * Math.sin(phase.shimmerOffset * Math.PI * 2)
      : 1;

    for (const [id, marker] of this.markers) {
      if (marker.kind === 'frame') {
        const { x, y, width, height } = marker.bounds;
        const sx = x * scale + vpX;
        const sy = y * scale + vpY;
        const sw = width * scale;
        const sh = height * scale;

        // Low-alpha pink shimmer wash (does NOT cover content).
        g.roundRect(sx, sy, sw, sh, radius);
        g.fill({ color: GENERATING_SHIMMER_COLOR, alpha: GENERATING_SHIMMER_ALPHA * shimmerPulse });

        // Pulsing pink border.
        g.roundRect(sx, sy, sw, sh, radius);
        g.stroke({ width: GENERATING_BORDER_WIDTH, color: GENERATING_BORDER_COLOR, alpha: phase.borderAlpha });
        continue;
      }

      // Element skeleton — opaque pink rounded-rect COVERING the element.
      const bounds = this.elementScreenBounds(marker);
      if (!bounds) continue;
      const { x: sx, y: sy, width: sw, height: sh } = bounds;

      // Settle (cross-fade) multiplier, 1 while building, easing to 0 once it
      // begins settling. Removing the marker entirely once fully faded.
      const settle = this.settling.get(id);
      let fade = 1;
      if (settle) {
        fade = settleAlpha(this.elapsedMs - settle.settleStartMs);
        if (fade <= 0) {
          // Fully revealed — retire the skeleton.
          this.markers.delete(id);
          this.settling.delete(id);
          continue;
        }
      }

      const baseAlpha = GENERATING_SKELETON_ALPHA * fade;

      // Opaque skeleton body hides the committed node beneath it.
      g.roundRect(sx, sy, sw, sh, radius);
      g.fill({ color: GENERATING_SHIMMER_COLOR, alpha: baseAlpha });

      // Scrolling shimmer wash on top of the body — only while still building.
      if (!settle) {
        g.roundRect(sx, sy, sw, sh, radius);
        g.fill({ color: 0xffffff, alpha: GENERATING_SHIMMER_ALPHA * shimmerPulse * fade });
      }
    }
  }

  destroy(): void {
    this.offKeyed?.();
    this.offKeyed = null;
    this.markers.clear();
    this.settling.clear();
    this.graphics?.destroy();
    this.graphics = null;
  }
}
