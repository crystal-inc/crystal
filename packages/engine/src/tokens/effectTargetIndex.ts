import type { Effect } from '@repo/paint';

/** Explicit rows keep their identity; default Apply may choose the first matching kind. */
export function effectTargetIndex(
  effects: readonly Effect[],
  target: { readonly effectKey?: string; readonly itemIndex?: number },
  defaultType?: Effect['type'],
): number {
  if (
    target.effectKey === undefined &&
    target.itemIndex === undefined &&
    defaultType !== undefined
  )
    return effects.findIndex((effect) => effect.type === defaultType);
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
