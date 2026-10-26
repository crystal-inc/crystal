/** Project a handle's growth onto its aspect-ratio diagonal without switching axes.
 * Inactive handle axes have zero extent; a point has no ratio to resize. */
export function uniformResizeFactor(
  width: number,
  height: number,
  growthX: number,
  growthY: number,
): number {
  const lengthSquared = width * width + height * height;
  return lengthSquared === 0
    ? 1
    : 1 + (width * growthX + height * growthY) / lengthSquared;
}
