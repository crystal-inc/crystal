/**
 * True if the "mod" modifier (Cmd on macOS, Ctrl on Windows/Linux) is held.
 * Accepts any event-like object that carries modifier state — KeyboardEvent,
 * MouseEvent, WheelEvent, PointerEvent — via a structural type.
 */
export function hasMod(e: { metaKey: boolean; ctrlKey: boolean }): boolean {
  return e.metaKey || e.ctrlKey;
}
