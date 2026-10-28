import type { SceneGraphLike } from '@repo/engine/scene';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import {
  createEffectiveTransformFrame,
  resolveEffectiveWorldAffine,
} from '../../core/effectiveTransform';
import { parentPlacement, type ParentPlacement } from './parentPlacement';

/** Call-local placements: one presence snapshot, ancestor composition and
 * inverse per parent across all roots and reflowed siblings in a drag plan. */
export function createParentPlacementFrame(
  context: SharedEngineContext,
  graph: SceneGraphLike,
) {
  const frame = createEffectiveTransformFrame(
    context.presence.getLocalPresence(),
  );
  const placements = new Map<string | null, ParentPlacement>();
  return (parentId: string | null): ParentPlacement => {
    let placement = placements.get(parentId);
    if (!placement) {
      placement = parentPlacement(graph, parentId, (id) =>
        resolveEffectiveWorldAffine(
          graph,
          context.worldTransformCache,
          id,
          frame,
        ),
      );
      placements.set(parentId, placement);
    }
    return placement;
  };
}
