const holds = new Set<symbol>();
const listeners = new Set<() => void>();

/**
 * Holds app-level notices (update ready, GitHub star) while a guided moment such as
 * the product tour is on screen. Returns the release; a notice already shown stays.
 */
export function holdAppNotices(): () => void {
  const hold = Symbol('app-notice-hold');
  holds.add(hold);
  return () => {
    if (!holds.delete(hold) || holds.size > 0) return;
    for (const listener of [...listeners]) listener();
  };
}

export function appNoticesHeld(): boolean {
  return holds.size > 0;
}

/** Runs `show` now, or once every hold is released. Returns the cancel. */
export function whenAppNoticesFree(show: () => void): () => void {
  if (holds.size === 0) {
    show();
    return () => {};
  }
  const listener = () => {
    if (holds.size > 0) return;
    listeners.delete(listener);
    show();
  };
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
