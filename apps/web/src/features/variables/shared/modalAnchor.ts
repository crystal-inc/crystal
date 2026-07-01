/**
 * Shared geometry for trigger-anchored variable modals (the advanced
 * `VariableManager` pop-out AND the `EditVariableModal` edit/create sheet).
 *
 * Lives in `shared/` (not `manager/`) so both the manager and the shared
 * components can read the SAME anchor math without `shared/` depending on
 * `manager/`. The manager-specific dimensions stay here too so the on-screen
 * clamp and the actual rendered size can never drift — both the `VariableManager`
 * shell and the pop-out anchor clamp read the SAME numbers.
 */

/** Expanded manager modal width in px — mirrors `w-[560px]` on the Dialog. */
export const MANAGER_MODAL_W = 560;
/** Expanded manager modal height in px — mirrors `h-[480px]` on the Dialog. */
export const MANAGER_MODAL_H = 480;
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
 * right edge when there's none (e.g. a trigger inside the floating manager).
 *
 * Returns the PREFERRED point only — NOT clamped. The editor never scrolls, so
 * nothing may end up off-screen: every consumer MUST keep the modal on-screen —
 * either route this through Floating UI's overlay (its offset/flip/shift/size
 * clamp it, and smarter than a hard clamp) OR, for a modal that positions at the
 * raw point (e.g. the `VariableManager` Dialog), use `anchorBesideTriggerOnScreen`.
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

function clamp(value: number, min: number, max: number): number {
  // When the modal is wider/taller than the viewport, `max < min`; pin to the
  // top-left margin so the modal's origin stays on-screen rather than NaN-ing
  // or flipping past the right edge.
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

/**
 * Clamp a trigger-relative anchor so the WHOLE modal stays inside the viewport
 * with a small margin, regardless of where the trigger sits (e.g. a right-edge
 * pop-out button that would otherwise push the modal off-screen).
 *
 * Pure — viewport size is passed in so it's testable without a DOM.
 */
export function clampAnchorToViewport(
  preferred: { x: number; y: number },
  viewport: { width: number; height: number },
  modal: { width: number; height: number } = {
    width: MANAGER_MODAL_W,
    height: MANAGER_MODAL_H,
  },
  margin = ANCHOR_MARGIN,
): { x: number; y: number } {
  return {
    x: clamp(preferred.x, margin, viewport.width - modal.width - margin),
    y: clamp(preferred.y, margin, viewport.height - modal.height - margin),
  };
}

/**
 * DOM-side convenience: anchor a modal beside the trigger's panel, then keep the
 * WHOLE modal inside the LIVE viewport. Composes `anchorBesideTrigger` +
 * `clampAnchorToViewport`, reading `window` here (the two building blocks stay
 * DOM-/window-free so they can be unit-tested).
 *
 * Reach for THIS when the modal positions itself at the raw anchor point (e.g.
 * the `VariableManager` Dialog). Modals that route the anchor through Floating
 * UI's overlay (offset/flip/shift/size already clamp) should pass the raw
 * `anchorBesideTrigger(el)` instead — no manual clamp needed.
 */
export function anchorBesideTriggerOnScreen(
  triggerEl: Element,
  margin = ANCHOR_MARGIN,
): { x: number; y: number } {
  return clampAnchorToViewport(anchorBesideTrigger(triggerEl, margin), {
    width: window.innerWidth,
    height: window.innerHeight,
  });
}
