export interface ClampOffscreenInput {
  left: number;
  top: number;
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
  /** Max fraction of the element allowed past an edge (e.g. 0.8). */
  ratio: number;
}

/**
 * Clamp a free-dragged element's top-left so at least `(1 - ratio)` of its
 * width/height stays within each axis of the viewport. Pure — no DOM. When the
 * element is larger than the viewport on an axis the bounds invert; we pin to
 * the far edge (keeps the leading corner reachable rather than lost).
 */
export function clampOffscreen({
  left,
  top,
  width,
  height,
  viewportWidth,
  viewportHeight,
  ratio,
}: ClampOffscreenInput): { left: number; top: number } {
  const clampAxis = (pos: number, size: number, viewport: number): number => {
    const min = -size * ratio;
    const max = viewport - size * (1 - ratio);
    if (min > max) return max; // element larger than viewport — pin to far edge
    return Math.min(Math.max(pos, min), max);
  };
  return {
    left: clampAxis(left, width, viewportWidth),
    top: clampAxis(top, height, viewportHeight),
  };
}
