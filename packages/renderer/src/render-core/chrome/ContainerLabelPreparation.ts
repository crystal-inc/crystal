import {
  isComponentIndexChangeSource,
  type ComponentIndexReader,
  type SceneGraphLike,
} from '@repo/engine/scene';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import type { GesturePresence } from '../../core/PresenceProvider';
import {
  effectiveInstanceRootGraph,
  effectiveSceneGraph,
} from '../../rendering/helpers/effectiveSceneGraph';
import {
  prepareContainerLabels,
  type PreparedContainerLabel,
} from '../../rendering/helpers/containerLabelLayout';

interface PreparedLabelSource {
  readonly graph: SceneGraphLike;
  readonly labels: readonly PreparedContainerLabel[];
}

/** Retains world-space label inputs while their source data is unchanged. */
export class ContainerLabelPreparation {
  private snapshot: PreparedLabelSource | null = null;
  private graph: SceneGraphLike | null = null;
  private graphVersion = -1;
  private pageId: string | null = null;
  private presence: GesturePresence | null = null;
  private components: ComponentIndexReader | null = null;
  private unsubscribeComponents: (() => void) | null = null;
  private readonly unsubscribeLocal: () => void;

  private readonly context: SharedEngineContext;

  constructor(context: SharedEngineContext) {
    this.context = context;
    this.unsubscribeLocal = context.localScene.subscribe(() =>
      this.invalidate(),
    );
  }

  invalidate(): void {
    this.snapshot = null;
  }

  read(): PreparedLabelSource {
    const ctx = this.context;
    const graph = ctx.state.getGraph();
    const graphVersion = graph.getVersion();
    const pageId = ctx.state.getActivePageId();
    const presence = ctx.presence.getLocalPresence();
    const components = ctx.state.getComponentIndex();
    if (components !== this.components) {
      this.unsubscribeComponents?.();
      this.components = components;
      this.unsubscribeComponents = isComponentIndexChangeSource(components)
        ? components.subscribeComponentIndex(() => this.invalidate())
        : null;
      this.invalidate();
    }
    // A read-only component index need not expose change notifications. Without
    // that capability its effective values cannot safely be retained across reads.
    if (
      this.snapshot === null ||
      this.unsubscribeComponents === null ||
      graph !== this.graph ||
      graphVersion !== this.graphVersion ||
      pageId !== this.pageId ||
      presence !== this.presence
    ) {
      const projected = effectiveInstanceRootGraph({
        pageId,
        graph: effectiveSceneGraph(graph, ctx.localScene),
        components,
      });
      this.snapshot = {
        graph: projected,
        labels: prepareContainerLabels({
          graph: projected,
          presence: ctx.presence,
          worldTransformCache: ctx.worldTransformCache,
        }),
      };
      this.graph = graph;
      this.graphVersion = graphVersion;
      this.pageId = pageId;
      this.presence = presence;
    }
    return this.snapshot;
  }

  dispose(): void {
    this.unsubscribeLocal();
    this.unsubscribeComponents?.();
    this.unsubscribeComponents = null;
    this.snapshot = null;
  }
}
