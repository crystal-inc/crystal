import {
  canonicalLinearSegment,
  mapAffinePoint,
  type Affine2D,
  type AffineBox,
  type Point,
  type WorldTransformCache,
} from '@repo/engine/geometry';
import type { BaseNode, LineNode, ArrowNode } from '@repo/engine/nodes';
import type { ResolvedSceneTarget, SceneGraphLike } from '@repo/engine/scene';
import {
  createEffectiveTransformFrame,
  projectAuthoredEditNode,
  resolveEffectiveWorldAffine,
  type EffectiveTransformFrame,
} from '../core/effectiveTransform';
import type { LocalPresenceReader } from '../core/PresenceProvider';

export interface LinearSegmentSelection {
  readonly points: readonly [Point, Point];
  readonly box: AffineBox;
}

/** Only a single straight directed segment uses endpoint controls. */
export function isLinearSegmentNode(
  node: BaseNode,
): node is LineNode | ArrowNode {
  return (
    (node.type === 'line' || node.type === 'arrow') &&
    node.components.points?.points.length === 2
  );
}

/** Directed endpoints own the selection axis, regardless of stroke thickness. */
export function linearSegmentSelection(
  node: BaseNode,
  world: Affine2D,
): LinearSegmentSelection | null {
  if (!isLinearSegmentNode(node)) return null;
  const points = node.components.points.points;
  const start = mapAffinePoint(world, { x: points[0]![0], y: points[0]![1] });
  const end = mapAffinePoint(world, { x: points[1]![0], y: points[1]![1] });
  if (![start.x, start.y, end.x, end.y].every(Number.isFinite)) return null;
  return {
    points: [start, end],
    box: { ...canonicalLinearSegment(start, end, 0).transform, skew: 0 },
  };
}

export function readLinearSegmentSelection(inputs: {
  graph: SceneGraphLike;
  worldTransformCache: WorldTransformCache;
  presence: LocalPresenceReader;
  nodeId: string;
  transformFrame?: EffectiveTransformFrame;
  resolved?: ResolvedSceneTarget;
}): LinearSegmentSelection | null {
  const { graph, nodeId, worldTransformCache, presence, resolved } = inputs;
  const node = resolved?.node ?? graph.getNode(nodeId);
  if (!node || !isLinearSegmentNode(node)) return null;
  if (resolved) return linearSegmentSelection(node, resolved.worldAffine);
  const frame =
    inputs.transformFrame ??
    createEffectiveTransformFrame(presence.getLocalPresence());
  return linearSegmentSelection(
    projectAuthoredEditNode(
      graph,
      worldTransformCache,
      node,
      frame.presence,
      frame,
    ),
    resolveEffectiveWorldAffine(graph, worldTransformCache, nodeId, frame),
  );
}
