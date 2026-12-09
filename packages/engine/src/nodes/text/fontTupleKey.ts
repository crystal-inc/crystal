/** Stable map key for a font family, weight, and style tuple. */
export function fontTupleKey(
  family: string,
  weight: number,
  italic: boolean,
): string {
  return `${family}|${weight}|${italic ? 'italic' : 'normal'}`;
}
