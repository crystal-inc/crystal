/** Preserve the standing popularity order in the settings list and in the add dialog. */
export function orderAgentList<T>(
  rows: readonly T[],
  isInstalled: (row: T) => boolean,
): { shown: readonly T[]; more: readonly T[] } {
  const shown: T[] = [];
  const more: T[] = [];
  for (const row of rows) (isInstalled(row) ? shown : more).push(row);
  return { shown, more };
}
