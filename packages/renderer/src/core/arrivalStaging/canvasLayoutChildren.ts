import type { ArrivalStagingRead } from './types';
import { holdsStaged } from './holdsStaged';

/** Children whose reservations participate in the canvas layout of this parent. */
export function canvasLayoutChildren<T extends { readonly id: string }>(
  children: readonly T[],
  staging: ArrivalStagingRead | undefined,
): readonly T[] {
  return holdsStaged(staging)
    ? children.filter(({ id }) => !staging.isStaged(id))
    : children;
}
