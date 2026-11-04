import type { SharedEngineContext } from '../../core/EnginePlugin';
import type {
  GesturePresence,
  LocalPresenceReader,
} from '../../core/PresenceProvider';
import type { CanvasStateProvider } from '../../types';
import type { RendererSceneRead } from '../../selection/projectSceneSelection';
import { effectiveSceneGraph } from './effectiveSceneGraph';
import { presenceSceneGraph } from './presenceSceneGraph';
import { projectedComponentIndex } from './projectedComponentIndex';
import { createInstanceLayoutNodeProjector } from '../../systems/sceneGeometry/instanceTextLayoutProjection';

/** An evaluated graph already contains the local pose; never decode it twice. */
export const EVALUATED_SCENE_PRESENCE: LocalPresenceReader = {
  getLocalPresence: () => null,
};

type VisibleSceneContext = Pick<
  SharedEngineContext,
  'localScene' | 'worldTransformCache' | 'getTextLayoutMetricsProvider'
> & {
  readonly presence: LocalPresenceReader;
  readonly state: Pick<
    CanvasStateProvider,
    'getGraph' | 'getActivePageId' | 'getComponentIndex'
  >;
};

/**
 * One visible hierarchy and its matching component sources. Decode Presence
 * against authored nodes while retaining LocalScene's settled derived geometry.
 * The caller owns this read's lifetime; an idle read keeps committed identities.
 */
export function visibleSceneRead(
  context: VisibleSceneContext,
  presence: GesturePresence | null = context.presence.getLocalPresence(),
): RendererSceneRead {
  const committed = context.state.getGraph();
  const effective = context.localScene.isEmpty()
    ? committed
    : effectiveSceneGraph(committed, context.localScene);
  const graph = presenceSceneGraph(
    effective,
    context.worldTransformCache,
    presence,
    committed,
  );
  const pageId = context.state.getActivePageId();
  const components = context.state.getComponentIndex();
  const projectLayoutNode = createInstanceLayoutNodeProjector(
    context.getTextLayoutMetricsProvider?.(),
  );
  return {
    ...(projectLayoutNode ? { projectLayoutNode } : {}),
    pageId,
    graph,
    components:
      graph === committed
        ? components
        : projectedComponentIndex(pageId, graph, components),
  };
}
