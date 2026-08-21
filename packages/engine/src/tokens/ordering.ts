/** Explicit UTF-16 code-unit ordering; never locale or container ordering. */
export function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
