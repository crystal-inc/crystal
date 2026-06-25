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
 * Anchor just to the right of a trigger element's top edge.
 *
 * Pure — the trigger's `DOMRect` is passed in so it's testable without a DOM.
 */
export function anchorFromTriggerRect(
  rect: DOMRect,
  margin = ANCHOR_MARGIN,
): { x: number; y: number } {
  return { x: rect.right + margin, y: rect.top };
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
