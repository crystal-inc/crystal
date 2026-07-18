// packages/renderer/src/core/RenderScheduler.ts

/**
 * Pure decision state machine for the render-on-demand rAF loop. Holds no
 * renderer, rAF, or DOM state — just the booleans the loop reads to decide whether
 * to run a frame and whether to re-arm for the next one. The engine owns the
 * actual `requestAnimationFrame` plumbing and consults this on every frame.
 *
 * Two sources keep the loop awake:
 *   - `needsRender` — a one-shot "something changed, paint once" flag, set by
 *     `invalidate()` (wake sources: store/presence/variable subscriptions,
 *     `requestRender()` from preview renderers, external `markDirty()`).
 *   - `animations` — a set of active continuous-animation tokens. While
 *     non-empty the loop runs every frame (e.g. a future caret-blink ticker).
 *     Nothing registers an animation today; the mechanism exists so adding a
 *     continuous animator later doesn't require re-touching the loop.
 *
 * Ordering contract (mirrors excalidraw's throttleRAF): `consumeRender()` is
 * called BEFORE the frame's render work runs, so an `invalidate()` arriving
 * mid-render (e.g. a subscription firing synchronously during render) sets
 * `needsRender` again and re-arms the loop for the next frame instead of being
 * cleared by the consume that already happened.
 */
export class RenderScheduler {
  /** One-shot "paint once" flag. Cleared by `consumeRender()`. */
  needsRender = false;

  /** Active continuous-animation tokens. While non-empty the loop runs. */
  private readonly animations = new Set<symbol | string>();

  /** Request a single render. Idempotent until consumed. */
  invalidate(): void {
    this.needsRender = true;
  }

  /** Register a continuous animation; the loop runs every frame until removed. */
  addAnimation(token: symbol | string): void {
    this.animations.add(token);
  }

  /** Deregister a continuous animation token. */
  removeAnimation(token: symbol | string): void {
    this.animations.delete(token);
  }

  /** Number of active continuous animations. */
  get animationCount(): number {
    return this.animations.size;
  }

  /**
   * Should this woken frame run the dirty pipeline + a stage render?
   *
   * @param dirtyEmpty        `DirtyFlags.isEmpty` from the just-flushed poll.
   * @param trackerHasPending `DirtyTracker.hasPending()` — work queued but not
   *                          yet flushed (a `markAll`/`markNode` that landed
   *                          before this frame's poll).
   */
  shouldRun(dirtyEmpty: boolean, trackerHasPending: boolean): boolean {
    return this.needsRender || !dirtyEmpty || trackerHasPending || this.animations.size > 0;
  }

  /**
   * After running a frame, should the loop re-arm rAF (vs. sleep)? Re-arm only
   * if more work is queued: an active animation, a fresh `invalidate()` that
   * arrived after `consumeRender()`, or tracker work queued during the frame
   * (e.g. LOD `markAll` from `systems.update`, or the error-recovery `markAll`).
   */
  shouldKeepLooping(trackerHasPending: boolean): boolean {
    return this.animations.size > 0 || this.needsRender || trackerHasPending;
  }

  /**
   * Clear the one-shot render flag. Call BEFORE running the frame's render work
   * so a concurrent `invalidate()` during the render re-arms for next frame.
   */
  consumeRender(): void {
    this.needsRender = false;
  }
}
