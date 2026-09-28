/** "1 usage", "3 usages" — English plurals only (spec §0). */
export function countNoun(
  count: number,
  singular: string,
  plural = `${singular}s`,
): string {
  return `${count} ${count === 1 ? singular : plural}`;
}
