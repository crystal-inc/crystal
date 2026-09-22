import type { ActionHead } from '../actionSpaceTypes';
import type { StandingLookup } from './outcomeOptions';

const NEAR_RANK = 8;

/** How strongly the target's siblings and closest references agree on ONE
 * outcome of this question. 0 = nothing nearby backs any option. */
export function headStrength(head: ActionHead, standing: StandingLookup): number {
  const near = (id: string) => {
    const entry = standing(id);
    return !!entry && (entry.sibling || entry.rank < NEAR_RANK);
  };
  const all = new Set<string>();
  let best = 0;
  for (const option of head.options) {
    const backing = new Set(option.evidenceIds.filter(near));
    for (const id of backing) all.add(id);
    best = Math.max(best, backing.size);
  }
  return all.size ? best / all.size : 0;
}

const isPropagation = (head: ActionHead) =>
  head.operation.startsWith('propagate:');

/** Selection before descendants; a just-authored edit first; then by strength.
 * Unsupported questions are asked only when the designer asked for suggestions. */
export function orderHeads(
  heads: readonly ActionHead[],
  standingFor: (targetId: string) => StandingLookup,
  options: { readonly roots: ReadonlySet<string>; readonly invoked: boolean },
): { readonly heads: ActionHead[]; readonly unsupported: number } {
  const scored = heads.map((head, index) => {
    const strength = isPropagation(head)
      ? 1
      : headStrength(head, standingFor(head.targetId));
    return { head, index, strength };
  });
  const unsupported = scored.filter((entry) => entry.strength === 0).length;
  const kept = options.invoked
    ? scored
    : scored.filter((entry) => entry.strength > 0);
  kept.sort(
    (a, b) =>
      Number(a.strength === 0) - Number(b.strength === 0) ||
      Number(!options.roots.has(a.head.targetId)) -
        Number(!options.roots.has(b.head.targetId)) ||
      Number(!isPropagation(a.head)) - Number(!isPropagation(b.head)) ||
      b.strength - a.strength ||
      a.index - b.index,
  );
  return { heads: kept.map((entry) => entry.head), unsupported };
}
