/** Gap (px) kept between any overlay and the viewport edge. */
export const OVERLAY_VIEWPORT_PADDING = 8;

/**
 * A free-dragged modal may hide at most this fraction of its size past any
 * viewport edge — so at least `(1 - MAX_OFFSCREEN_RATIO)` always stays grabbable.
 */
export const MAX_OFFSCREEN_RATIO = 0.8;
