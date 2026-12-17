const DEFAULT_FLOW_NAME = /^Flow (\d+)$/;

/**
 * The name a new flow gets: `Flow N` with the smallest N ≥ 1 that no name in
 * `taken` already uses. Only names of exactly that shape count, so a flow
 * renamed to `Onboarding` frees its number and `Flow 2b` holds none.
 */
export function nextPrototypeFlowName(taken: Iterable<string>): string {
  const used = new Set<number>();
  for (const name of taken) {
    const match = DEFAULT_FLOW_NAME.exec(name.trim());
    if (match) used.add(Number(match[1]));
  }
  let n = 1;
  while (used.has(n)) n++;
  return `Flow ${n}`;
}
