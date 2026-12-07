import type { SharedEngineContext } from '../EnginePlugin';

/**
 * A snap walk's excluded ids plus every staged landing and departure root:
 * neither is on the canvas, so nothing lines up against it.
 */
export function withStagedRoots(
  context: Pick<SharedEngineContext, 'staging'>,
  excludeIds: readonly string[],
): readonly string[] {
  const staging = context.staging;
  if (staging === undefined) return excludeIds;
  const roots = [
    ...staging.stagedRoots(),
    ...(staging.departingRoots?.() ?? []),
  ];
  return roots.length === 0 ? excludeIds : [...excludeIds, ...roots];
}
