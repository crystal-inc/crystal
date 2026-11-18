export function rememberActiveTab<T>(
  history: readonly T[] | undefined,
  active: T,
): readonly T[] {
  if (history?.[0] === active) return history;
  return [active, ...(history?.filter((id) => id !== active) ?? [])];
}

export function tabAfterLeaving<T>(
  history: readonly T[] | undefined,
  remaining: readonly T[],
  fallback: T | undefined,
): T | undefined {
  const available = new Set(remaining);
  return history?.find((id) => available.has(id)) ?? fallback;
}
