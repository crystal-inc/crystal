/**
 * A keyed dwell timer: fires once the pointer has stayed on one target for
 * `delay`. Frame dragging uses it to enter a container; Auto Layout spacing
 * uses it to reveal chrome.
 *
 * The owner decides what counts as dwelling by choosing when to call schedule:
 * frame dragging restarts on movement; spacing reveal restarts only when the
 * pointer enters a different band. Leaving the target (cancel) is immediate.
 * The timer never mutates anything; it only notifies its owner when it fires.
 */
export class DwellTimer {
  private targetKey: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  private readonly delay: number;
  private readonly onFire: (targetKey: string) => void;

  constructor(delay: number, onFire: (targetKey: string) => void) {
    this.delay = delay;
    this.onFire = onFire;
  }

  /**
   * Start (or restart) the dwell timer for the given target. Every call
   * resets the countdown; the owner decides whether motion within that target
   * should call schedule again.
   */
  schedule(targetKey: string): void {
    this.cancel();
    this.targetKey = targetKey;
    this.timer = setTimeout(() => {
      const key = this.targetKey!;
      this.targetKey = null;
      this.timer = null;
      this.onFire(key);
    }, this.delay);
  }

  /** Cancel a pending dwell without firing (e.g. cursor left the target). */
  cancel(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.targetKey = null;
  }

  /**
   * Fire immediately if a target is pending, and return its key. Frame dragging
   * uses this on pointerup so releasing still commits the pending frame.
   * Returns null if nothing is pending.
   */
  flush(): string | null {
    const key = this.targetKey;
    this.cancel();
    return key;
  }

  get pending(): string | null {
    return this.targetKey;
  }
}
