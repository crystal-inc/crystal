/**
 * Dwell timer for drag-into-frame absorption.
 *
 * Entering a frame is deferred: the pointer must hover over a candidate
 * frame for `delay` ms before it's considered "eligible for absorption".
 * Quick pass-throughs do not fire. Leaving a frame (cancel) is immediate.
 *
 * This version does no graph mutation — it only notifies the owning gesture
 * when the timer fires, so the gesture can record the intended reparent and
 * commit it on pointerup.
 */
export class FrameEnterDwell {
  private frameId: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  private readonly delay: number;
  private readonly onFire: (frameId: string) => void;

  constructor(delay: number, onFire: (frameId: string) => void) {
    this.delay = delay;
    this.onFire = onFire;
  }

  /**
   * Start (or restart) the dwell timer for the given frame. Every call
   * resets the countdown — the timer only fires if the pointer stays
   * still for `delay` ms. Quick pass-throughs (continuous pointermove)
   * therefore never trigger entry, matching the "pause to enter" UX.
   */
  schedule(frameId: string): void {
    this.cancel();
    this.frameId = frameId;
    this.timer = setTimeout(() => {
      const id = this.frameId!;
      this.frameId = null;
      this.timer = null;
      this.onFire(id);
    }, this.delay);
  }

  /** Cancel a pending entry without firing (e.g. cursor left the frame). */
  cancel(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.frameId = null;
  }

  /**
   * Fire immediately if a frame is pending, and return it. Used on
   * pointerup so releasing the mouse still commits the pending frame.
   * Returns null if nothing is pending.
   */
  flush(): string | null {
    const id = this.frameId;
    this.cancel();
    return id;
  }

  get pending(): string | null {
    return this.frameId;
  }
}
