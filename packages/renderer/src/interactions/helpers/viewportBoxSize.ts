export interface ViewportBoxSize {
  width: number;
  height: number;
}

export function calculateViewportBoxClickSize(
  shortestApplicationSide: number,
  viewportScale: number,
  maxSize: ViewportBoxSize,
): ViewportBoxSize {
  const responsiveSize = Math.max(
    4,
    (0.5 * shortestApplicationSide) / viewportScale,
  );
  return {
    width: Math.round(Math.min(maxSize.width, responsiveSize)),
    height: Math.round(Math.min(maxSize.height, responsiveSize)),
  };
}
