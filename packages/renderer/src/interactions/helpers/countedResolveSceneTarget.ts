// packages/renderer/src/interactions/helpers/countedResolveSceneTarget.ts
import {
  resolveSceneTarget,
  type ResolveSceneTargetInput,
} from '@repo/engine/scene';
import { noteInteractionOp } from '../interactionCost';

/**
 * `resolveSceneTarget`, counted.
 *
 * The other two counted operations are the renderer's own and count themselves.
 * This one belongs to `@repo/engine`, which is a pure domain package that must
 * not carry a profiler counter for a consumer's benefit — so the count lives
 * here, on the renderer's side of the boundary. Interaction and selection
 * call sites use this wrapper; the renderer's lint rule prevents a direct
 * engine import there. Frame-only callers remain outside the routed scope.
 *
 * Calls from another package or an unguarded renderer path that bypasses this
 * wrapper remain invisible, so the count is still a lower bound.
 */
export function countedResolveSceneTarget(
  input: ResolveSceneTargetInput,
): ReturnType<typeof resolveSceneTarget> {
  noteInteractionOp('resolveSceneTarget');
  return resolveSceneTarget(input);
}
