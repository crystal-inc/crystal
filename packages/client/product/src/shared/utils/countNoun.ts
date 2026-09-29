/** "1 usage", "3 usages" — the product's one count phrase. English plurals only. */
export function countNoun(
  count: number,
  singular: string,
  plural = `${singular}s`,
): string {
  return `${count} ${count === 1 ? singular : plural}`;
}
