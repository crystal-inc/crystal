import type { SharedEngineContext } from '../../core/EnginePlugin';
import { effectiveSceneGraph } from '../../rendering/helpers/effectiveSceneGraph';
import { presenceSceneGraph } from '../../rendering/helpers/presenceSceneGraph';
import type { RendererSceneRead } from '../../selection/projectSceneSelection';

/**
 * The scene every resolver in the interaction layer reads: preview hierarchy
 * merged in from `LocalScene`, and the local gesture's in-flight values on top.
 *
 * It is one function because it has to be one ANSWER. Both press surfaces —
 * `SelectionHandler` and `NodeDragInteraction` — resolve targets, ask what a
 * container will accept, and read an instance's effective box, and a target
 * resolved from one picture in one of them and another picture in the other is
 * the same two-answers fault this whole change is about, one level down.
 *
 * Identical to the committed read whenever nothing is in flight, which is every
 * ordinary press.
 */
export function drawnSceneRead(
  context: SharedEngineContext,
): RendererSceneRead {
  return {
    pageId: context.state.getActivePageId(),
    graph: presenceSceneGraph(
      effectiveSceneGraph(context.state.getGraph(), context.localScene),
      context.worldTransformCache,
      context.presence.getLocalPresence(),
      context.state.getGraph(),
    ),
    components: context.state.getComponentIndex(),
  };
}
