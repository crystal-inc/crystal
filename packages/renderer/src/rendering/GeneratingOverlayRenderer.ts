// packages/renderer/src/rendering/GeneratingOverlayRenderer.ts
import { Graphics } from 'pixi.js';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';
import {
  GENERATING_BORDER_COLOR,
  GENERATING_BORDER_WIDTH,
  GENERATING_BORDER_RADIUS,
  GENERATING_SHIMMER_COLOR,
  GENERATING_SHIMMER_ALPHA,
} from '../config';
import { computeGeneratingPhase } from './generatingOverlayPhase';

/**
 * Marker key prefix written by the AI agent producer (`@repo/ai`) on run start.
 * Full key shape: `ai/generating/{frameId}`. The renderer is producer-agnostic
 * — it only knows the prefix + the payload shape it reads below.
 */
const GENERATING_KEY_PATTERN = 'ai/generating/*';

/** Structural shape of the keyed-presence payload (mirrors the producer). The
 *  renderer must not import `@repo/ai`, so this is validated defensively. */
interface GeneratingMarker {
  frameId: string;
  bounds: { x: number; y: number; width: number; height: number };
}

function isGeneratingMarker(v: unknown): v is GeneratingMarker {
  if (typeof v !== 'object' || v === null) return false;
  const m = v as Record<string, unknown>;
  if (typeof m.frameId !== 'string') return false;
  const b = m.bounds as Record<string, unknown> | undefined;
  return (
    typeof b === 'object' &&
    b !== null &&
    typeof b.x === 'number' &&
    typeof b.y === 'number' &&
    typeof b.width === 'number' &&
    typeof b.height === 'number'
  );
}

/**
 * Draws a distinct "generating" style (indigo pulsing border + a low-alpha
 * scrolling shimmer fill) over every ghost frame the AI agent marked via
 * `ai/generating/{frameId}` keyed presence. Lives on the UI (screen-space)
 * layer and animates from the `tick(deltaMs)` hook, re-arming `requestAnimation`
 * every frame while any marker exists so idle scenes stay cheap.
 *
 * The overlay reads everything it needs (frame id + world bounds) from the
 * marker payload itself, so it is robust against the per-stage preview push
 * clobbering the destination ghost in the LocalScene.
 */
export class GeneratingOverlayRenderer extends BaseRenderer {
  readonly name = 'generatingOverlay';
  private graphics: Graphics | null = null;
  private markers = new Map<string, GeneratingMarker>();
  private elapsedMs = 0;
  private hasDrawn = false;
  private offKeyed: (() => void) | null = null;

  /** Single gate so OS reduce-motion can suppress animation later (not wired
   *  yet — when false, the border renders static at max alpha, no shimmer). */
  private animationsEnabled = true;

  init(context: EngineContext): void {
    super.init(context);
    this.graphics = new Graphics();
    this.graphics.interactive = false;
    context.layers.ui.addChild(this.graphics);

    this.offKeyed = context.presence.subscribeKeyed(
      GENERATING_KEY_PATTERN,
      (_userId, _key, value) => {
        if (value == null) {
          // A clear (null) for a key — drop the matching marker by id.
          for (const [id, m] of this.markers) {
            if (`ai/generating/${m.frameId}` === _key) {
              this.markers.delete(id);
              break;
            }
          }
        } else if (isGeneratingMarker(value)) {
          this.markers.set(value.frameId, value);
        }
        // Wake the loop so tick() picks up the change immediately.
        context.requestRender();
      },
    );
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
      return;
    }

    if (this.animationsEnabled) this.elapsedMs += deltaMs;
    this.draw();
    // Keep the rAF loop warm for the next frame while any frame is generating.
    this.context.requestAnimation();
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

    for (const marker of this.markers.values()) {
      const { x, y, width, height } = marker.bounds;
      const sx = x * scale + vpX;
      const sy = y * scale + vpY;
      const sw = width * scale;
      const sh = height * scale;
      const radius = GENERATING_BORDER_RADIUS;

      // Shimmer fill — a low-alpha indigo wash. The scroll offset modulates its
      // alpha so it visibly breathes (a full tiling-gradient sprite is overkill
      // for the linchpin; this reads as "working" without extra textures).
      const shimmerAlpha =
        GENERATING_SHIMMER_ALPHA * (0.5 + 0.5 * Math.sin(phase.shimmerOffset * Math.PI * 2));
      g.roundRect(sx, sy, sw, sh, radius);
      g.fill({ color: GENERATING_SHIMMER_COLOR, alpha: shimmerAlpha });

      // Pulsing indigo border.
      g.roundRect(sx, sy, sw, sh, radius);
      g.stroke({ width: GENERATING_BORDER_WIDTH, color: GENERATING_BORDER_COLOR, alpha: phase.borderAlpha });
    }
  }

  destroy(): void {
    this.offKeyed?.();
    this.offKeyed = null;
    this.markers.clear();
    this.graphics?.destroy();
    this.graphics = null;
  }
}
