/** Rejects a numeric payload measure above its locked inclusive maximum. */
export function assertNativeSceneLimit(
  actual: number,
  limit: number,
  label: string,
): void {
  if (actual > limit) throw new Error(`${label} exceeds limit ${limit}`);
}
