/**
 * App-wide geometry for trigger-anchored modals: where a modal PREFERS to sit
 * relative to the control that opened it.
 *
 * Not feature-specific — the helpers degrade gracefully outside the editor (no
 * enclosing `<aside>` → anchor beside the trigger itself), so any screen can
 * anchor a modal beside a button.
 *
 * Keeping the modal on-screen is the OVERLAY's job, not this module's: every
 * consumer routes the point through Floating UI, whose offset/flip/shift/size
 * middleware clamps it, and more cleverly than a hard clamp could. A hard
 * viewport clamp lived here for the one modal that positioned itself at the raw
 * point — the floating Token manager — and was removed with it (§10.5).
 */

/** Min gap kept between a trigger-anchored modal and the viewport edge, and the
 *  default offset placing the modal just to the right of its trigger. */
export const ANCHOR_MARGIN = 8;

/**
 * Anchor just to the right of a SURFACE's right edge, vertically aligned to the
 * trigger's top. Splitting X (surface) from Y (trigger) is what lets the modal
 * sit BESIDE the panel that holds the trigger instead of overlapping it.
 *
 * Pure — the geometry is passed in so it's testable without a DOM.
 */
export function anchorBesideSurface(
  surfaceRight: number,
  triggerTop: number,
  margin = ANCHOR_MARGIN,
): { x: number; y: number } {
  return { x: surfaceRight + margin, y: triggerTop };
}

/**
 * Anchor a modal just OUTSIDE the panel/menu that holds `triggerEl` (so it sits
 * beside it, never over it), aligned to the trigger's top. Uses the nearest
 * enclosing panel (`<aside>`) as the surface; falls back to the trigger's own
 * right edge when there's none (a trigger outside any panel).
 *
 * Returns the PREFERRED point only — NOT clamped. The editor never scrolls, so
 * nothing may end up off-screen: every consumer MUST route this through Floating
 * UI's overlay, whose offset/flip/shift/size middleware keeps the modal in the
 * viewport.
 */
export function anchorBesideTrigger(
  triggerEl: Element,
  margin = ANCHOR_MARGIN,
): { x: number; y: number } {
  const surface = triggerEl.closest('aside') ?? triggerEl;
  return anchorBesideSurface(
    surface.getBoundingClientRect().right,
    triggerEl.getBoundingClientRect().top,
    margin,
  );
}
