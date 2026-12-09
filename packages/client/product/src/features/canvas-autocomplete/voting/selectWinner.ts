import type { CompletionVerdict, ValidCompletion } from '../types';
import { canonicalPatchKey } from './canonicalPatchKey';

export interface Winner {
  readonly completion: ValidCompletion;
  readonly key: string;
  readonly votes: number;
}

export type NoWinner = { readonly reason: 'no-consensus' | 'none-valid' };

/** A slot whose patch cannot be keyed abstains, like a rejected one — it never sinks the whole vote. */
function keyOf(completion: ValidCompletion): string | null {
  try {
    return canonicalPatchKey(completion);
  } catch {
    return null;
  }
}

/**
 * `k >= 2` needs two structurally equal patches; `k === 1` takes the only valid reply.
 * Rejected and unkeyable slots abstain. Ties go to the earliest slot.
 */
export function selectWinner(
  verdicts: readonly CompletionVerdict[],
  k: number,
): Winner | NoWinner {
  const groups = new Map<
    string,
    { completion: ValidCompletion; votes: number }
  >();
  for (const verdict of verdicts) {
    if (verdict.kind !== 'patch') continue;
    const key = keyOf(verdict);
    if (key === null) continue;
    const group = groups.get(key);
    if (group) group.votes += 1;
    else groups.set(key, { completion: verdict, votes: 1 });
  }
  if (groups.size === 0) return { reason: 'none-valid' };
  const needed = k >= 2 ? 2 : 1;
  let best: { key: string; completion: ValidCompletion; votes: number } | null =
    null;
  for (const [key, group] of groups) {
    if (group.votes >= needed && (best === null || group.votes > best.votes))
      best = { key, ...group };
  }
  return best ?? { reason: 'no-consensus' };
}
