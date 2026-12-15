import { withStagedRoots } from '../../core/arrivalStaging/snapExclusions';
import type { Bounds, Point } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import {
  getSnapTargetsForParent,
  reconcileSnapGuides,
  type SnapLine,
  type SnapWriteError,
  getObjectSnapThreshold,
  SnapTargetIndex,
} from '@repo/engine/snapping';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import type { SnapGuideStore } from '../../render-core/chrome/SnapGuideStore';

/** Aligns a drawing endpoint without moving its fixed pointer-down anchor. */
export class CreationSnapSession {
  private graphVersion = -1;
  private stagingRevision: number | undefined;
  private feedback: SnapLine[] = [];
  private readonly anchor: Point | null;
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
    anchor: Point | null = null,
  ) {
    this.context = context;
    this.graph = graph;
    this.parentId = parentId;
    this.nodeId = nodeId;
    this.anchor = anchor;
  }

  /** `writeError`: what the whole-pixel write moved the snapped box by. */
  publishFinalBounds(bounds: Bounds, writeError?: SnapWriteError): void {
    this.context
      .getPlugin<SnapGuideStore>('snap')
      ?.setGuides(reconcileSnapGuides(bounds, this.feedback, writeError));
  }

  snap(point: Point, bypass: boolean): Point {
    const guides = this.context.getPlugin<SnapGuideStore>('snap');
    if (bypass) {
      this.feedback = [];
      guides?.clearGuides();
      return point;
    }
    const stagingRevision = this.context.staging?.revision;
    if (
      this.graphVersion !== this.graph.getVersion() ||
      this.stagingRevision !== stagingRevision
    ) {
      this.targetIndex = new SnapTargetIndex(
        getSnapTargetsForParent(
          this.graph,
          this.parentId,
          withStagedRoots(this.context, [this.nodeId]),
        ),
      );
      this.graphVersion = this.graph.getVersion();
      this.stagingRevision = stagingRevision;
    }
    const result = this.targetIndex.compute(
      { ...point, width: 0, height: 0 },
      getObjectSnapThreshold(this.context.state.getViewport()),
    );
    this.feedback = [
      ...result.guides,
      ...(this.anchor
        ? this.targetIndex.compute({ ...this.anchor, width: 0, height: 0 }, 0)
            .guides
        : []),
    ];
    guides?.setGuides(this.feedback);
    return { x: result.x, y: result.y };
  }
}
