/**
 * The modifier keys an event carries, and what a canvas gesture means by them.
 */

/**
 * True if the "mod" modifier (Cmd on macOS, Ctrl on Windows/Linux) is held.
 * Accepts any event-like object that carries modifier state — KeyboardEvent,
 * MouseEvent, WheelEvent, PointerEvent — via a structural type.
 *
 * It is platform-BLIND: either key satisfies it. Where the distinction matters
 * — Cmd and physical Control must mean different things on the same Mac — read
 * `normalizeCanvasModifiers` instead, which asks the platform.
 */
export function hasMod(e: { metaKey: boolean; ctrlKey: boolean }): boolean {
  return e.metaKey || e.ctrlKey;
}

/**
 * Whether the shortcut vocabulary is Apple's (⌘/⌥) rather than Ctrl/Alt.
 *
 * The ONE place this is decided. `navigator.platform` is deprecated, so this
 * reads the user agent — good enough for picking a glyph or a primary modifier,
 * and deliberately NOT the same question as "which OS is this shell built for",
 * which only the native host can answer (see
 * `apps/native/src/host/nativePlatformClass.ts`).
 */
export function isApplePlatformUA(userAgent: string): boolean {
  return /Mac|iPhone|iPad|iPod/.test(userAgent);
}

/**
 * The modifier state of any input event. Structural rather than
 * `Pick<KeyboardEvent, …>` so a PointerEvent (a press) and a KeyboardEvent (a
 * key pressed mid-gesture) are both read directly, without either being
 * converted into the other's shape first.
 */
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
 * What the held keys MEAN to a canvas gesture, named once so no call site has
 * to restate "Option duplicates" as `event.altKey`.
 *
 * The four are independent by construction, which is the point: `duplicate` and
 * `snapBypass` are separate fields because Option must turn a Move into a
 * Duplicate WITHOUT also taking the gesture off the snap grid, and `primary`
 * and `snapBypass` are separate because on a Mac they are different physical
 * keys that a single `metaKey || ctrlKey` read would fuse.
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

/**
 * Read an event's modifier keys as canvas meanings.
 *
 * `userAgent` is a parameter rather than a module-level constant so the mapping
 * is testable on both platforms from one process, and so a host that knows its
 * platform better than the UA string does can say so.
 */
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
