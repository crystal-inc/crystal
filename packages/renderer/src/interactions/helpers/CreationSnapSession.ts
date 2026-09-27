import type { Point } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import {
  getSnapTargetsForParent,
  getObjectSnapThreshold,
  SnapTargetIndex,
} from '@repo/engine/snapping';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import type { SnapGuideStore } from '../../render-core/chrome/SnapGuideStore';

/** Aligns a drawing endpoint without moving its fixed pointer-down anchor. */
export class CreationSnapSession {
  private graphVersion = -1;
  private targetIndex = new SnapTargetIndex([]);

  private readonly context: SharedEngineContext;
  private readonly graph: SceneGraphLike;
  private readonly parentId: string | null;
  private readonly nodeId: string;

  constructor(
    context: SharedEngineContext,
    graph: SceneGraphLike,
    parentId: string | null,
    nodeId: string,
  ) {
    this.context = context;
    this.graph = graph;
    this.parentId = parentId;
    this.nodeId = nodeId;
  }

  snap(point: Point, bypass: boolean): Point {
    const guides = this.context.getPlugin<SnapGuideStore>('snap');
    if (bypass) {
      guides?.clearGuides();
      return point;
    }
    if (this.graphVersion !== this.graph.getVersion()) {
      this.targetIndex = new SnapTargetIndex(
        getSnapTargetsForParent(this.graph, this.parentId, [this.nodeId]),
      );
      this.graphVersion = this.graph.getVersion();
    }
    const result = this.targetIndex.compute(
      { ...point, width: 0, height: 0 },
      getObjectSnapThreshold(this.context.state.getViewport()),
    );
    guides?.setGuides(result.guides);
    return { x: result.x, y: result.y };
  }
}
