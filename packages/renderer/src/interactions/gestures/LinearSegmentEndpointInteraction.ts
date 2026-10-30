import { getNodeAutoLayout, manualResizeSizing } from '@repo/engine/layout';
import { isLinearSegmentNode } from '../../selection/linearSegmentSelection';
import {
  canonicalLinearSegment,
  snapSegmentEndpoint,
  IDENTITY_AFFINE,
  invertAffine,
  mapAffinePoint,
  nodeWorldAffine,
  type Point,
} from '@repo/engine/geometry';
import { componentFieldTarget, type BaseNode } from '@repo/engine/nodes';
import {
  createSetPropertyIntent,
  createSetStructureIntent,
} from '@repo/engine/operations';
import { nodeSceneTarget, type SceneGraphLike } from '@repo/engine/scene';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import { LINE_ANGLE_SNAP_DEGREES } from '../../config';
import type { CursorManager } from '../../systems/CursorManager';
import { ENDPOINT_CURSOR } from '../cursors';
import { SceneLiveEditSession } from '../SceneLiveEditSession';
import { SceneGeometryProjection } from '../../systems/SceneGeometryProjection';
import { selectedNodeIds } from '../../selection/projectSceneSelection';
import { drawnSceneRead } from '../helpers/drawnSceneRead';

interface EndpointDrag {
  readonly gesture: SceneLiveEditSession;
  readonly graph: SceneGraphLike;
  readonly pageId: string;
  readonly nodeId: string;
  readonly parentId: string | null;
  readonly index: 0 | 1;
  readonly points: readonly [Point, Point];
  readonly cursorStart: Point;
  readonly height: number;
}

/** Endpoint-specific input; preview, validation, history and commit stay in SceneLiveEditSession. */
export class LinearSegmentEndpointInteraction {
  private drag: EndpointDrag | null = null;
  private readonly context: SharedEngineContext;

  constructor(context: SharedEngineContext) {
    this.context = context;
  }

  get isActive(): boolean {
    return this.drag !== null;
  }

  begin(
    index: 0 | 1,
    points: readonly [Point, Point],
    worldPoint: Point,
  ): boolean {
    if (this.drag || !this.context.state.isEditable()) return false;
    const ids = selectedNodeIds(this.context.state.getSelection());
    if (ids.size !== 1) return false;
    const nodeId = ids.values().next().value;
    if (nodeId === undefined) return false;
    const graph = this.context.state.getGraph();
    const node = graph.getNode(nodeId);
    if (!node || !isLinearSegmentNode(node)) return false;
    const gesture = new SceneLiveEditSession({
      state: this.context.state,
      geometry: new SceneGeometryProjection({
        getTextLayoutMetrics: () =>
          this.context.getTextLayoutMetricsProvider?.() ?? null,
      }),
      preview: {
        kind: 'presence',
        presence: this.context.presence,
        gestureKind: 'local-transform',
        seedNodeIds: [nodeId],
      },
    });
    gesture.begin();
    this.drag = {
      gesture,
      graph,
      nodeId,
      pageId: this.context.state.getActivePageId(),
      parentId: node.parentId,
      index,
      points,
      cursorStart: worldPoint,
      height: node.components.transform.height,
    };
    this.cursorManager()?.setTemporary(ENDPOINT_CURSOR);
    return true;
  }

  move(worldPoint: Point, shiftKey: boolean): void {
    const drag = this.drag;
    if (!drag) return;
    const node = this.currentNode(drag);
    if (!node) {
      this.cancel();
      return;
    }
    // Preserve where the control was grabbed instead of jumping the endpoint to the pointer.
    let moving = {
      x: drag.points[drag.index].x + worldPoint.x - drag.cursorStart.x,
      y: drag.points[drag.index].y + worldPoint.y - drag.cursorStart.y,
    };
    if (shiftKey) {
      moving = snapSegmentEndpoint(
        drag.points[drag.index === 0 ? 1 : 0],
        moving,
        LINE_ANGLE_SNAP_DEGREES,
      );
    }
    const graph = drawnSceneRead(this.context).graph;
    const toParent = invertAffine(
      node.parentId ? nodeWorldAffine(graph, node.parentId) : IDENTITY_AFFINE,
    );
    const start = mapAffinePoint(
      toParent,
      drag.index === 0 ? moving : drag.points[0],
    );
    const end = mapAffinePoint(
      toParent,
      drag.index === 1 ? moving : drag.points[1],
    );
    const segment = canonicalLinearSegment(start, end, drag.height);
    const target = nodeSceneTarget(drag.nodeId);
    const parent = drag.graph.getParent(node.id);
    const sizing = manualResizeSizing(
      node,
      parent ? getNodeAutoLayout(parent) : null,
      'horizontal',
    );
    // Publish the baseline too: the session retains prior intent keys on return.
    const sizingIntents = sizing.item
      ? [
          createSetPropertyIntent(
            target,
            componentFieldTarget('layoutChild', [
              'sizing',
              'horizontal',
            ] as const),
            segment.transform.width !== node.components.transform.width
              ? sizing.item
              : node.components.layoutChild!.sizing.horizontal,
          ),
        ]
      : [];
    try {
      drag.gesture.preview([
        ...sizingIntents,
        createSetPropertyIntent(
          target,
          componentFieldTarget('transform', ['x']),
          segment.transform.x,
        ),
        createSetPropertyIntent(
          target,
          componentFieldTarget('transform', ['y']),
          segment.transform.y,
        ),
        createSetPropertyIntent(
          target,
          componentFieldTarget('transform', ['width']),
          segment.transform.width,
        ),
        createSetPropertyIntent(
          target,
          componentFieldTarget('transform', ['height']),
          segment.transform.height,
        ),
        createSetPropertyIntent(
          target,
          componentFieldTarget('transform', ['rotation']),
          segment.transform.rotation,
        ),
        // Endpoint order already carries the visual direction, including a former reflection.
        ...(node.components.transform.flipHorizontal
          ? [
              createSetPropertyIntent(
                target,
                componentFieldTarget('transform', ['flipHorizontal']),
                false,
              ),
            ]
          : []),
        createSetStructureIntent(
          target,
          componentFieldTarget('points', ['points']),
          segment.points,
        ),
      ]);
    } catch (error) {
      this.cancel();
      throw error;
    }
  }

  async finish(cancelled: boolean): Promise<void> {
    const drag = this.drag;
    if (!drag) return;
    try {
      if (!cancelled && this.currentNode(drag))
        await drag.gesture.commit('Move endpoint');
    } finally {
      this.cancel();
    }
  }

  cancel(): void {
    this.drag?.gesture.cancel();
    this.drag = null;
    this.cursorManager()?.resetTemporary();
  }

  private currentNode(drag: EndpointDrag): BaseNode | null {
    if (
      !this.context.state.isEditable() ||
      this.context.state.getGraph() !== drag.graph ||
      this.context.state.getActivePageId() !== drag.pageId
    )
      return null;
    const node = drag.graph.getNode(drag.nodeId);
    return node && node.parentId === drag.parentId && isLinearSegmentNode(node)
      ? node
      : null;
  }

  private cursorManager() {
    return this.context.getPlugin<CursorManager>('cursorManager');
  }
}
