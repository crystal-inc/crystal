import {
  boundsIntersectQuad,
  invertAffine,
  mapAffinePoint,
  type Point,
} from '@repo/engine/geometry';
import { distanceToPlacedBox, type SceneGraphLike } from '@repo/engine/scene';
import { canReparentNode } from '@repo/engine/nodes';
import type { SharedEngineContext } from '../../../core/EnginePlugin';
import {
  createEffectiveTransformFrame,
  getEffectiveWorldCorners,
  resolveEffectiveWorldAffine,
  type EffectiveTransformFrame,
} from '../../../core/effectiveTransform';

type Corners = readonly [Point, Point, Point, Point];

/** One gesture's protection for roots grabbed outside their original parent.
 * It expires on full box exit or entry into another frame; no shape-specific
 * geometry, combined selection bounds, or previous-frame presence is involved. */
export class DragOutsideParentProtection {
  private readonly roots = new Map<
    string,
    { parentId: string; corners: Corners }
  >();

  private readonly context: SharedEngineContext;

  constructor(
    context: SharedEngineContext,
    graph: SceneGraphLike,
    rootIds: readonly string[],
    pointer: Point,
  ) {
    this.context = context;
    const frame = createEffectiveTransformFrame(
      context.presence.getLocalPresence(),
    );
    for (const id of rootIds) {
      const node = graph.getNode(id);
      if (!node || !canReparentNode(node)) continue;
      const parentId = node.parentId;
      const parent = parentId ? graph.getNode(parentId) : null;
      if (!parentId || !parent) continue;
      const { width, height } = parent.components.transform;
      const affine = resolveEffectiveWorldAffine(
        graph,
        context.worldTransformCache,
        parentId,
        frame,
      );
      if (
        distanceToPlacedBox(
          affine,
          { minX: 0, minY: 0, maxX: width, maxY: height },
          pointer,
        ) === 0
      )
        continue;
      const corners = getEffectiveWorldCorners(
        graph,
        context.worldTransformCache,
        context.presence,
        id,
        frame,
      );
      if (corners) this.roots.set(id, { parentId, corners });
    }
  }

  forget(sourceId: string): void {
    this.roots.delete(sourceId);
  }

  retains(
    sourceId: string,
    parentId: string | null,
    graph: SceneGraphLike,
    delta: Point,
    frame: EffectiveTransformFrame,
  ): boolean {
    const root = this.roots.get(sourceId);
    if (!root || root.parentId !== parentId) return false;
    const parent = graph.getNode(root.parentId);
    if (!parent) {
      this.forget(sourceId);
      return false;
    }
    try {
      const inverse = invertAffine(
        resolveEffectiveWorldAffine(
          graph,
          this.context.worldTransformCache,
          root.parentId,
          frame,
        ),
      );
      const translate = (point: Point) =>
        mapAffinePoint(inverse, { x: point.x + delta.x, y: point.y + delta.y });
      const corners = root.corners;
      const intersects = boundsIntersectQuad(
        {
          x: 0,
          y: 0,
          width: parent.components.transform.width,
          height: parent.components.transform.height,
        },
        [
          translate(corners[0]),
          translate(corners[1]),
          translate(corners[2]),
          translate(corners[3]),
        ],
      );
      if (!intersects) this.forget(sourceId);
      return intersects;
    } catch {
      this.forget(sourceId);
      return false;
    }
  }
}
