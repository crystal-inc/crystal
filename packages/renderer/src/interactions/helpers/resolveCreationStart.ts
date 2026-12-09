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

/** Resolve insertion and alignment together, after the raw press activates a drag. */
export function resolveCreationStart(
  context: SharedEngineContext,
  rawStart: Point,
  child: BaseNode,
  bypass: boolean,
): { anchor: Point; parentId: string | null; guides: SnapLine[] } {
  const graph = context.state.getGraph();
  const insertionGraph = effectiveSceneGraph(graph, context.localScene);
  const threshold = getObjectSnapThreshold(context.state.getViewport());
  const accepts = (parent: BaseNode, effectiveGraph: typeof insertionGraph) =>
    canAcceptChildInGraph(effectiveGraph, parent, child);
  const containingParentId = findCanvasInsertionTarget(
    context,
    insertionGraph,
    rawStart,
    {
      accepts,
    },
  );
  const parentId =
    containingParentId ??
    findCanvasInsertionTarget(context, insertionGraph, rawStart, {
      pointTolerance: bypass ? 0 : threshold,
      accepts,
    });
  if (bypass) return { anchor: rawStart, parentId, guides: [] };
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
