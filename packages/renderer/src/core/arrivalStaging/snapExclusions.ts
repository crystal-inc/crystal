import type { SharedEngineContext } from '../EnginePlugin';

/**
 * A snap walk's excluded ids plus every staged landing root: a landing is
 * not on the canvas yet, so nothing lines up against it.
 */
export function withStagedRoots(
  context: Pick<SharedEngineContext, 'staging'>,
  excludeIds: readonly string[],
): readonly string[] {
  const roots = context.staging?.stagedRoots() ?? [];
  return roots.length === 0 ? excludeIds : [...excludeIds, ...roots];
}
