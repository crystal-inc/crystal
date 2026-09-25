/**
 * The modifier keys an event carries, and what a canvas gesture means by them.
 */

/**
 * True if the "mod" modifier (Cmd on macOS, Ctrl on Windows/Linux) is held.
 * Accepts any event-like object that carries modifier state — KeyboardEvent,
 * MouseEvent, WheelEvent, PointerEvent — via a structural type.
 * Platform-blind; use `normalizeCanvasModifiers` when Cmd and Control differ.
 */
export function hasMod(e: { metaKey: boolean; ctrlKey: boolean }): boolean {
  return e.metaKey || e.ctrlKey;
}

/**
 * Whether the shortcut vocabulary is Apple's (⌘/⌥) rather than Ctrl/Alt, read
 * from the user agent. Not "which OS is this shell built for" — only the native
 * host answers that.
 */
export function isApplePlatformUA(userAgent: string): boolean {
  return /Mac|iPhone|iPad|iPod/.test(userAgent);
}

/** The modifier state of any input event (pointer or keyboard alike). */
export interface ModifierState {
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
}

/** Nothing held — the base a test or a synthetic event spreads over. */
export const EMPTY_MODIFIERS: ModifierState = {
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
};

/**
 * What the held keys MEAN to a canvas gesture. The fields are independent: Option
 * duplicates without bypassing snap, and on a Mac `primary` (Cmd) and
 * `snapBypass` (Control) are different physical keys.
 */
export interface CanvasModifiers {
  /** Deep-select / drill: Cmd on Apple platforms, Ctrl everywhere else. */
  readonly primary: boolean;
  /** Option/Alt — turns a Move into a Duplicate. */
  readonly duplicate: boolean;
  /** PHYSICAL Control — the temporary snap bypass, on every platform. */
  readonly snapBypass: boolean;
  /** Shift — constrain the gesture to one axis. */
  readonly axisLock: boolean;
}

/** Read an event's modifier keys as canvas meanings for the given platform. */
export function normalizeCanvasModifiers(
  event: ModifierState,
  userAgent: string = globalThis.navigator?.userAgent ?? '',
): CanvasModifiers {
  return {
    primary: isApplePlatformUA(userAgent) ? event.metaKey : event.ctrlKey,
    duplicate: event.altKey,
    snapBypass: event.ctrlKey,
    axisLock: event.shiftKey,
  };
}
