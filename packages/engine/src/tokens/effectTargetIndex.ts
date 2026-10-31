import type { Effect } from '@repo/paint';

/** Stable identities win; an index may address only a still-unstamped item. */
export function effectTargetIndex(
  effects: readonly Effect[],
  target: { readonly effectKey?: string; readonly itemIndex?: number },
): number {
  if (target.effectKey === undefined)
    return effects[target.itemIndex ?? 0] ? (target.itemIndex ?? 0) : -1;
  const found = effects.findIndex(
    (effect) => effect.referenceId === target.effectKey,
  );
  if (found >= 0) return found;
  const index = target.itemIndex;
  return index !== undefined &&
    effects[index] !== undefined &&
    effects[index]!.referenceId === undefined
    ? index
    : -1;
}
