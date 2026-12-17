import { withStagedRoots } from '../../core/arrivalStaging/snapExclusions';
import type { Point } from '@repo/engine/geometry';
import { canAcceptChildInGraph, type BaseNode } from '@repo/engine/nodes';
import {
  computeSnap,
  getObjectSnapThreshold,
  getSnapTargetsForParent,
  getSnapTarget,
  resolveSnapCandidates,
  type SnapLine,
} from '@repo/engine/snapping';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import { findCanvasInsertionTarget } from '../../render-core/chrome/AutoLayoutInsertionPreview';
import { effectiveSceneGraph } from '../../rendering/helpers/effectiveSceneGraph';

/**
 * The container a tool creates `child` in at `point`: the one containing the
 * point that accepts this child, else its nearest accepting ancestor, else the
 * page root (`null`). A lazy child is built only when a candidate is tested.
 */
export function resolveCreationParent(
  context: SharedEngineContext,
  point: Point,
  child: BaseNode | (() => BaseNode),
  pointTolerance = 0,
): string | null {
  let built = typeof child === 'function' ? null : child;
  return findCanvasInsertionTarget(
    context,
    effectiveSceneGraph(context.state.getGraph(), context.localScene),
    point,
    {
      pointTolerance,
      accepts: (parent, graph) =>
        canAcceptChildInGraph(
          graph,
          parent,
          (built ??= (child as () => BaseNode)()),
        ),
    },
  );
}

/** Resolve insertion and alignment together, after the raw press activates a drag. */
export function resolveCreationStart(
  context: SharedEngineContext,
  rawStart: Point,
  child: BaseNode,
  bypass: boolean,
): { anchor: Point; parentId: string | null; guides: SnapLine[] } {
  const graph = context.state.getGraph();
  const threshold = getObjectSnapThreshold(context.state.getViewport());
  const containingParentId = resolveCreationParent(context, rawStart, child);
  if (bypass)
    return { anchor: rawStart, parentId: containingParentId, guides: [] };
  // Within snap distance outside a frame's edge, the frame adopts the child.
  const parentId =
    containingParentId ??
    resolveCreationParent(context, rawStart, child, threshold);
  const targets = getSnapTargetsForParent(
    graph,
    parentId,
    withStagedRoots(context, []),
  );
  // Outside adoption requires contact with this parent's actual boundary.
  // Freeze each outside axis there before considering sibling alignments.
  const parent =
    parentId && !containingParentId ? getSnapTarget(graph, parentId) : null;
  if (parent?.kind === 'frame') {
    const rawBounds = { ...rawStart, width: 0, height: 0 };
    if (resolveSnapCandidates(rawBounds, [parent], threshold).corner) {
      const result = computeSnap(rawBounds, [parent], threshold);
      return {
        anchor: { x: result.x, y: result.y },
        parentId,
        guides: result.guides,
      };
    }
    const { x, y, width, height } = parent.bounds;
    const anchor = {
      x: Math.max(x, Math.min(x + width, rawStart.x)),
      y: Math.max(y, Math.min(y + height, rawStart.y)),
    };
    const allowedAxes = (['x', 'y'] as const).filter(
      (axis) => anchor[axis] === rawStart[axis],
    );
    const result = computeSnap(
      { ...anchor, width: 0, height: 0 },
      targets,
      threshold,
      { allowedAxes },
    );
    const finalAnchor = { x: result.x, y: result.y };
    return {
      anchor: finalAnchor,
      parentId,
      guides: [
        ...result.guides,
        ...computeSnap({ ...finalAnchor, width: 0, height: 0 }, [parent], 0)
          .guides,
      ],
    };
  }
  const result = computeSnap(
    { ...rawStart, width: 0, height: 0 },
    targets,
    threshold,
  );
  return {
    anchor: { x: result.x, y: result.y },
    parentId,
    guides: result.guides,
  };
}
