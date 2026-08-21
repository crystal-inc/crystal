/**
 * App-wide geometry for trigger-anchored modals: where a modal PREFERS to sit
 * relative to the control that opened it, and — for the ones that position
 * themselves at that raw point — how it is kept on-screen.
 *
 * Not feature-specific — the helpers degrade gracefully outside the editor (no
 * enclosing `<aside>` → anchor beside the trigger itself), so any screen can
 * anchor a modal beside a button.
 *
 * Two on-screen paths, and a consumer belongs to exactly one. A modal routed
 * through Floating UI's overlay needs nothing from here: its
 * offset/flip/shift/size middleware clamps the point, and more cleverly than a
 * hard clamp could. A modal that renders AT the raw anchor so it can be dragged
 * — the floating Token manager — has no such middleware, so it takes
 * `anchorBesideTriggerFullyOnScreen`, a hard viewport clamp.
 *
 * Size-agnostic: each caller passes its OWN modal dimensions (a feature
 * constant, e.g. the Token manager's `MANAGER_MODAL_W/H`) — there is no
 * baked-in default, so no consumer's size leaks into this shared module.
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
 * nothing may end up off-screen: every consumer MUST keep the modal on-screen —
 * either route this through Floating UI's overlay (its offset/flip/shift/size
 * clamp it, and smarter than a hard clamp) OR, for a modal that positions at the
 * raw point (a draggable Dialog), use `anchorBesideTriggerFullyOnScreen`.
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
 * Clamp a trigger-relative anchor so the WHOLE modal (100%) stays inside the
 * viewport with a small margin, regardless of where the trigger sits (e.g. a
 * right-edge pop-out button that would otherwise push the modal off-screen).
 *
 * The FULL-visibility guarantee is what the name encodes — contrast ui-kit's
 * `clampOffscreen`, which keeps only a fraction on-screen (draggable bounds).
 *
 * Pure — viewport + modal size are passed in so it's testable without a DOM.
 */
export function clampAnchorFullyOnScreen(
  preferred: { x: number; y: number },
  viewport: { width: number; height: number },
  modal: { width: number; height: number },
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
 * `clampAnchorFullyOnScreen`, reading `window` here (the two building blocks stay
 * DOM-/window-free so they can be unit-tested).
 *
 * `modal` is the caller's OWN modal size — pass a feature constant (e.g.
 * `MANAGER_MODAL_W/H`). Reach for THIS when the modal positions itself at the
 * raw anchor point (a draggable Dialog). Modals that route the anchor through
 * Floating UI's overlay should pass the raw `anchorBesideTrigger(el)` instead.
 */
export function anchorBesideTriggerFullyOnScreen(
  triggerEl: Element,
  modal: { width: number; height: number },
  margin = ANCHOR_MARGIN,
): { x: number; y: number } {
  return clampAnchorFullyOnScreen(
    anchorBesideTrigger(triggerEl, margin),
    { width: window.innerWidth, height: window.innerHeight },
    modal,
  );
}
