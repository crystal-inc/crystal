/** One frame of live node translation, including its indexed pointing hint. */
import type { Point } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { NodeComponentOverride } from '../../../core/PresenceProvider';
import type { NodePresenceFrame } from '../../NodeLiveEditSession';
import type { DragPlacementPlan } from './DragPlacementPlan';

/** Present only when the committed index and every carried root are stable. */
export interface RigidDragSource {
  readonly graph: SceneGraphLike;
  readonly version: number;
  readonly carriedIds: ReadonlySet<string>;
  readonly primaryId: string;
  readonly primaryStart: Point;
  readonly otherStarts: ReadonlyMap<string, Point>;
  readonly dx: number;
  readonly dy: number;
}

/**
 * Convert the placement plan once for presence. A rigid Move also describes
 * how the same committed R-tree can answer pointing questions at its live
 * position. Rounding differences are measured during the already-required
 * override walk; if they exceed one world unit, use the general search instead.
 * An empty plan has no preview, preserving the current presence frame.
 */
export function buildDragPreview(
  graph: SceneGraphLike,
  plan: DragPlacementPlan,
  rigidSource?: RigidDragSource,
): NodePresenceFrame | null {
  const overrides = new Map<string, NodeComponentOverride>();
  let rigid = rigidSource !== undefined;
  let errorX = 0;
  let errorY = 0;
  for (const [id, target] of plan.worldTargets) {
    const node = graph.getNode(id);
    if (!node) {
      rigid = false;
      continue;
    }
    overrides.set(id, {
      transform: { ...node.components.transform, x: target.x, y: target.y },
    });
    if (rigid && rigidSource) {
      const start =
        id === rigidSource.primaryId
          ? rigidSource.primaryStart
          : rigidSource.otherStarts.get(id);
      if (!start) {
        rigid = false;
      } else {
        errorX = Math.max(
          errorX,
          Math.abs(target.x - start.x - rigidSource.dx),
        );
        errorY = Math.max(
          errorY,
          Math.abs(target.y - start.y - rigidSource.dy),
        );
      }
    }
  }
  if (overrides.size === 0) return null;
  const frame: NodePresenceFrame = {
    nodeIds: [...overrides.keys()],
    overrides,
    transformSpace: 'world',
  };
  // A translation whose roots need substantially different displacements is
  // not a tight inverse query; the general live-bounds search handles it.
  if (!rigid || !rigidSource || errorX > 1 || errorY > 1) return frame;
  return {
    ...frame,
    rigidTranslation: {
      sourceGraph: rigidSource.graph,
      sourceVersion: rigidSource.version,
      dx: rigidSource.dx,
      dy: rigidSource.dy,
      errorX: errorX + 1e-6,
      errorY: errorY + 1e-6,
      nodeIds: rigidSource.carriedIds,
    },
  };
}
