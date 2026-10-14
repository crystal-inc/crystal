// packages/renderer/src/core/RemoteCursorInterpolator.ts

/**
 * Smooths remote collaborators' cursors between sparse network presence updates
 * (7f.3). Multiplayer cursor positions arrive at the network tick rate (sparse,
 * jittery); rendering them verbatim teleports the cursor each update. This
 * interpolator holds per-user `{ current, target }` state and
 * eases `current` toward `target` every render frame so a remote cursor GLIDES
 * and SETTLES instead of jumping.
 *
 * Easing is critically-damped exponential smoothing — frame-rate independent:
 *
 *   factor   = 1 - exp(-dt / τ)
 *   current += (target - current) * factor
 *
 * `τ` (the time-constant) sets how fast the cursor catches up: after ≈ 3τ the gap
 * is ~95% closed, after ≈ 5τ it's settled. `dt` is the real elapsed ms between
 * ticks, so the glide looks identical at 30fps or 120fps. When `current` lands
 * within `SETTLE_EPSILON` world units of `target` it SNAPS exactly to the target
 * and the user is marked settled (no more easing work, no perpetual sub-pixel
 * drift keeping the loop awake).
 *
 * Keep-awake contract: `isAnimating()` is true while ANY user is still easing.
 * The engine's render loop reads it to `addAnimation` / `removeAnimation` a
 * `RenderScheduler` token. The path stays dormant until remote presences are
 * available.
 *
 * Input source: page-filtered collaborator snapshots in ChromeProducer. The
 * producer supplies the target-receipt clock so sleeping time is excluded when
 * a settled cursor begins a new glide.

 */

/** A remote user's target cursor state, as it arrives from a presence tick. */
export interface RemoteCursorTarget {
  /** Target world X. */
  x: number;
  /** Target world Y. */
  y: number;
  /** The user's color (0xRRGGBBAA straight) — carried through, never eased. */
  color: number;
  /** The user's display name — carried through, never eased. */
  name: string;
}

/** The eased cursor state for one user, emitted by `tick`. */
export interface EasedCursor {
  /** Eased world X. */
  x: number;
  /** Eased world Y. */
  y: number;
  /** The user's color (0xRRGGBBAA straight). */
  color: number;
  /** The user's display name. */
  name: string;
}

/** Per-user mutable easing state. */
interface CursorState {
  currentX: number;
  currentY: number;
  targetX: number;
  targetY: number;
  color: number;
  name: string;
  /** True once `current` has snapped to `target` (no easing left to do). */
  settled: boolean;
}

/** Easing time-constant in ms. ~80ms → a snappy-but-smooth catch-up. */
const TAU_MS = 80;
/** Within this many world units of the target, snap exactly + mark settled. */
const SETTLE_EPSILON = 0.01;

export class RemoteCursorInterpolator {
  private readonly users = new Map<string, CursorState>();
  /** Timestamp of the previous `tick`, for the real-dt smoothing. `null` = none yet. */
  private lastTickMs: number | null = null;

  /**
   * Update the per-user targets from a remote presence tick. A user already being
   * tracked has its target (+ color/name) updated and is re-armed for easing if it
   * moved; a NEW user is seeded with `current = target` so it appears AT its first
   * position instead of gliding in from the origin; a user absent from `targets` is
   * dropped.
   */
  setTargets(
    targets: ReadonlyMap<string, RemoteCursorTarget>,
    nowMs?: number,
  ): void {
    const wasAnimating = this.isAnimating();
    // Drop users no longer present.
    for (const id of this.users.keys()) {
      if (!targets.has(id)) this.users.delete(id);
    }
    for (const [id, t] of targets) {
      const existing = this.users.get(id);
      if (existing === undefined) {
        // Fresh user — snap to the first target (no ease from origin).
        this.users.set(id, {
          currentX: t.x,
          currentY: t.y,
          targetX: t.x,
          targetY: t.y,
          color: t.color,
          name: t.name,
          settled: true,
        });
      } else {
        existing.targetX = t.x;
        existing.targetY = t.y;
        existing.color = t.color;
        existing.name = t.name;
        // Re-arm easing if the target actually moved away from current.
        if (
          Math.abs(t.x - existing.currentX) > SETTLE_EPSILON ||
          Math.abs(t.y - existing.currentY) > SETTLE_EPSILON
        ) {
          existing.settled = false;
        }
      }
    }
    // Time asleep belongs to no interpolation. A fresh moving target starts
    // its clock at receipt instead of spending the whole idle gap in one step.
    if (!wasAnimating && this.isAnimating() && nowMs !== undefined)
      this.lastTickMs = nowMs;
  }

  /**
   * Advance the easing by the real elapsed time since the previous `tick` and
   * return the current eased state per user. Call once per render frame with the
   * frame's timestamp (ms). The first tick (no prior timestamp) just emits the
   * current state without easing.
   */
  tick(nowMs: number): Map<string, EasedCursor> {
    const dt =
      this.lastTickMs === null ? 0 : Math.max(0, nowMs - this.lastTickMs);
    this.lastTickMs = nowMs;
    // Frame-rate-independent smoothing factor. dt 0 → 0 (no movement this frame).
    const factor = dt > 0 ? 1 - Math.exp(-dt / TAU_MS) : 0;

    const out = new Map<string, EasedCursor>();
    for (const [id, s] of this.users) {
      if (!s.settled && factor > 0) {
        s.currentX += (s.targetX - s.currentX) * factor;
        s.currentY += (s.targetY - s.currentY) * factor;
        // Within epsilon → snap exactly + settle (stops sub-pixel drift).
        if (
          Math.abs(s.targetX - s.currentX) <= SETTLE_EPSILON &&
          Math.abs(s.targetY - s.currentY) <= SETTLE_EPSILON
        ) {
          s.currentX = s.targetX;
          s.currentY = s.targetY;
          s.settled = true;
        }
      }
      out.set(id, {
        x: s.currentX,
        y: s.currentY,
        color: s.color,
        name: s.name,
      });
    }
    return out;
  }

  /**
   * Whether any tracked cursor is still easing toward its target. The render loop
   * consults this to keep itself awake (an active animation token) while cursors
   * glide, and to release it once every cursor has settled.
   */
  isAnimating(): boolean {
    for (const s of this.users.values()) {
      if (!s.settled) return true;
    }
    return false;
  }

  /** Number of tracked remote cursors (for introspection / tests). */
  get size(): number {
    return this.users.size;
  }

  /** Drop all tracked cursors + reset the tick clock. */
  clear(): void {
    this.users.clear();
    this.lastTickMs = null;
  }
}
