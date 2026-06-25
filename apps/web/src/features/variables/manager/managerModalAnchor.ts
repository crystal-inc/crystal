/**
 * Shared geometry for the advanced `VariableManager` pop-out modal.
 *
 * The dimensions live here (not inline in the Dialog className) so the
 * on-screen clamp and the actual rendered size can never drift — both the
 * `VariableManager` shell and the pop-out anchor clamp read the SAME numbers.
 */

/** Expanded modal width in px — mirrors `w-[560px]` on the Dialog. */
export const MANAGER_MODAL_W = 560;
/** Expanded modal height in px — mirrors `h-[480px]` on the Dialog. */
export const MANAGER_MODAL_H = 480;
/** Min gap kept between the modal and the viewport edge. */
export const MANAGER_MODAL_MARGIN = 8;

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
  margin = MANAGER_MODAL_MARGIN,
): { x: number; y: number } {
  return {
    x: clamp(preferred.x, margin, viewport.width - modal.width - margin),
    y: clamp(preferred.y, margin, viewport.height - modal.height - margin),
  };
}
