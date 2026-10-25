/** The axis changed most from the initial scale drives proportional resizing. */
export function uniformResizeFactor(
  horizontal: number,
  vertical: number,
): number {
  return Math.abs(horizontal - 1) >= Math.abs(vertical - 1)
    ? horizontal
    : vertical;
}
