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
 * here, on the renderer's side of the boundary, and every renderer call site
 * goes through this wrapper instead of the engine function directly.
 *
 * The cost of that arrangement is honest and worth stating: a renderer call
 * site that imports the engine function directly is invisible to the count. A
 * lint rule could close that, but a wrapper nobody is obliged to use is still
 * better than a counter in the domain model.
 */
export function countedResolveSceneTarget(
  input: ResolveSceneTargetInput,
): ReturnType<typeof resolveSceneTarget> {
  noteInteractionOp('resolveSceneTarget');
  return resolveSceneTarget(input);
}
