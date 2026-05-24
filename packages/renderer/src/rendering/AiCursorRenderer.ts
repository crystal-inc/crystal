// packages/renderer/src/rendering/AiCursorRenderer.ts
import { Graphics } from 'pixi.js';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';
import {
  AI_CURSOR_COLOR,
  AI_CURSOR_SIZE_PX,
  AI_CURSOR_BUBBLE_OFFSET_PX,
  AI_CURSOR_BUBBLE_RADIUS_PX,
  AI_CURSOR_BUBBLE_ALPHA,
  AI_CURSOR_PULSE_PERIOD_MS,
  AI_CURSOR_PULSE_MIN_SCALE,
  AI_CURSOR_PULSE_MAX_SCALE,
} from '../config';
import { tweenTo, type CursorPoint } from './aiCursorTween';

/**
 * Marker key prefix written by the AI agent producer (`@repo/ai`) as ops reveal
 * during a build. Full key shape: `ai/cursor/{runId}`. The renderer is
 * producer-agnostic — it only knows the prefix + the payload shape below.
 */
const AI_CURSOR_KEY_PATTERN = 'ai/cursor/*';

const TWO_PI = Math.PI * 2;

/** Structural shape of the keyed-presence payload (mirrors the producer). The
 *  renderer must not import `@repo/ai`, so this is validated defensively. */
interface AiCursorMarker {
  targetNodeId: string;
  bounds: { x: number; y: number; width: number; height: number };
}

function isAiCursorMarker(v: unknown): v is AiCursorMarker {
  if (typeof v !== 'object' || v === null) return false;
  const m = v as Record<string, unknown>;
  if (typeof m.targetNodeId !== 'string') return false;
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
 * Roving "AI cursor" — an indigo pointer with a pulsing "…" bubble that eases
 * toward the SCREEN-space center of the node the agent is currently placing
 * (read from `ai/cursor/{runId}` keyed presence). Lives on the UI (screen-space)
 * layer, tweens via the `tick(deltaMs)` hook, and re-arms `requestAnimation`
 * every frame WHILE a target exists so idle scenes stay cheap.
 *
 * The cursor only moves while a target is set. On clear (null payload / run end)
 * it fades from the canvas and the animation loop stops — no idle wander.
 *
 * Reads everything it needs (target world bounds) from the marker payload, so
 * it never resolves a ghost id against the LocalScene.
 */
export class AiCursorRenderer extends BaseRenderer {
  readonly name = 'aiCursor';
  private graphics: Graphics | null = null;
  /** Latest active cursor target by key (last writer wins per key). */
  private markers = new Map<string, AiCursorMarker>();
  private elapsedMs = 0;
  /** Current eased screen position; null until the first target appears. */
  private position: CursorPoint | null = null;
  private hasDrawn = false;
  private offKeyed: (() => void) | null = null;

  /** Single gate so OS reduce-motion can suppress motion later (not wired yet —
   *  when false, the cursor jumps straight to the target with no pulse). */
  private animationsEnabled = true;

  init(context: EngineContext): void {
    super.init(context);
    this.graphics = new Graphics();
    this.graphics.interactive = false;
    context.layers.ui.addChild(this.graphics);

    this.offKeyed = context.presence.subscribeKeyed(AI_CURSOR_KEY_PATTERN, (_userId, key, value) => {
      if (value == null) {
        this.markers.delete(key);
      } else if (isAiCursorMarker(value)) {
        this.markers.set(key, value);
      }
      // Wake the loop so tick() picks up the change immediately.
      context.requestRender();
    });
  }

  // Drawing is driven from tick() (continuous tween), not the dirty-gated
  // update() path — tick runs every frame while we re-arm requestAnimation.
  shouldUpdate(_dirty: DirtyFlags): boolean {
    return false;
  }

  update(_dirty: DirtyFlags): void {
    // no-op — see tick()
  }

  /** Pick the active target's SCREEN-space center, or null when idle. */
  private targetScreenPoint(): CursorPoint | null {
    // Use the most-recently-set marker (single run in practice).
    let marker: AiCursorMarker | undefined;
    for (const m of this.markers.values()) marker = m;
    if (!marker) return null;

    const { x: vpX, y: vpY, scale } = this.context.state.getViewport();
    const cx = marker.bounds.x + marker.bounds.width / 2;
    const cy = marker.bounds.y + marker.bounds.height / 2;
    return { x: cx * scale + vpX, y: cy * scale + vpY };
  }

  tick(deltaMs: number): void {
    if (!this.graphics) return;

    const target = this.targetScreenPoint();

    if (!target) {
      // Idle: clear once, drop the position, don't re-arm animation.
      if (this.hasDrawn) {
        this.graphics.clear();
        this.hasDrawn = false;
        this.context.requestRender();
      }
      this.position = null;
      this.elapsedMs = 0;
      return;
    }

    // First sighting of a target: spawn the cursor directly on it (no fly-in
    // from a stale origin).
    if (!this.position) this.position = { x: target.x, y: target.y };

    if (this.animationsEnabled) {
      this.elapsedMs += deltaMs;
      this.position = tweenTo(this.position, target, deltaMs).point;
    } else {
      this.position = { x: target.x, y: target.y };
    }

    this.draw(this.position);
    // Keep the rAF loop warm while a cursor is active.
    this.context.requestAnimation();
  }

  private draw(p: CursorPoint): void {
    const g = this.graphics;
    if (!g) return;
    g.clear();
    this.hasDrawn = true;

    const size = AI_CURSOR_SIZE_PX;

    // Arrow pointer — a small filled triangle anchored at (p.x, p.y), pointing
    // up-left like a native cursor.
    g.poly([
      p.x, p.y,
      p.x + size * 0.62, p.y + size * 0.28,
      p.x + size * 0.28, p.y + size * 0.62,
    ]);
    g.fill({ color: AI_CURSOR_COLOR, alpha: 1 });

    // Pulsing "…" bubble offset to the lower-right of the pointer tip.
    const pulse = this.animationsEnabled
      ? AI_CURSOR_PULSE_MIN_SCALE +
        ((Math.sin((this.elapsedMs / AI_CURSOR_PULSE_PERIOD_MS) * TWO_PI) + 1) / 2) *
          (AI_CURSOR_PULSE_MAX_SCALE - AI_CURSOR_PULSE_MIN_SCALE)
      : 1;
    const r = AI_CURSOR_BUBBLE_RADIUS_PX * pulse;
    const bx = p.x + size + AI_CURSOR_BUBBLE_OFFSET_PX + r;
    const by = p.y + size * 0.5;

    g.circle(bx, by, r);
    g.fill({ color: AI_CURSOR_COLOR, alpha: AI_CURSOR_BUBBLE_ALPHA });

    // Three dots inside the bubble (the "thinking…" affordance).
    const dotR = Math.max(0.8, r * 0.16);
    const gap = r * 0.5;
    for (let i = -1; i <= 1; i++) {
      g.circle(bx + i * gap, by, dotR);
    }
    g.fill({ color: 0xffffff, alpha: 1 });
  }

  destroy(): void {
    this.offKeyed?.();
    this.offKeyed = null;
    this.markers.clear();
    this.position = null;
    this.graphics?.destroy();
    this.graphics = null;
  }
}
