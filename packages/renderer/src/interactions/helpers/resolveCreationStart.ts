import type { Point } from '@repo/engine/geometry';
import { canAcceptChildInGraph, type BaseNode } from '@repo/engine/nodes';
import {
  computeSnap,
  getObjectSnapThreshold,
  getSnapTargetsForParent,
  type SnapLine,
} from '@repo/engine/snapping';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import { findCanvasInsertionTarget } from '../../render-core/chrome/AutoLayoutInsertionPreview';

/** Resolve insertion and alignment together, after the raw press activates a drag. */
export function resolveCreationStart(
  context: SharedEngineContext,
  rawStart: Point,
  child: BaseNode,
  bypass: boolean,
): { anchor: Point; parentId: string | null; guides: SnapLine[] } {
  const graph = context.state.getGraph();
  const threshold = getObjectSnapThreshold(context.state.getViewport());
  const parentId = findCanvasInsertionTarget(context, rawStart, {
    pointTolerance: bypass ? 0 : threshold,
    accepts: (parent, effectiveGraph) =>
      canAcceptChildInGraph(effectiveGraph, parent, child),
  });
  if (bypass) return { anchor: rawStart, parentId, guides: [] };
  const result = computeSnap(
    { ...rawStart, width: 0, height: 0 },
    getSnapTargetsForParent(graph, parentId),
    threshold,
  );
  return {
    anchor: { x: result.x, y: result.y },
    parentId,
    guides: result.guides,
  };
}
