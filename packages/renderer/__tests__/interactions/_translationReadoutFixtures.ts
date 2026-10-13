import type { BaseNode } from '@repo/engine/nodes';
import {
  getWorldTransform,
  getNodeAuthoredPosition,
  nodeWorldAffine,
  WorldTransformCache,
} from '@repo/engine/geometry';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { PreparedDragTranslation } from '../../src/interactions/gestures/NodeDragInteraction/PreparedDragTranslation';
import type { AuthoredPositionReadout } from '../../src/core/PreparedTranslationReadout';
import {
  createEffectiveTransformFrame,
  projectAuthoredEditNode,
} from '../../src/core/effectiveTransform';
import type { GesturePresence } from '../../src/core/PresenceProvider';
export function oracle(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  nodes: readonly BaseNode[],
  presence: GesturePresence,
): AuthoredPositionReadout {
  const world = new WorldTransformCache();
  const frame = createEffectiveTransformFrame(presence);
  const points = nodes.map((node) =>
    getNodeAuthoredPosition(
      projectAuthoredEditNode(graph, world, node, presence, frame),
    ),
  );
  world.dispose();
  const axis = (key: 'x' | 'y') =>
    points.length === 0
      ? undefined
      : points.every((p) => Object.is(p[key], points[0]![key]))
        ? points[0]![key]
        : ('mixed' as const);
  return { x: axis('x'), y: axis('y') };
}
export function plan(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  nodes: readonly BaseNode[],
) {
  const primary = nodes[0]!;
  const start = getWorldTransform(graph, primary.id);
  return {
    start,
    prepared: PreparedDragTranslation.prepare({
      graph,
      sourceGraph: graph,
      sourceVersion: graph.getVersion(),
      primaryId: primary.id,
      primaryStart: start,
      otherStarts: new Map(
        nodes.slice(1).map((n) => [n.id, getWorldTransform(graph, n.id)]),
      ),
      carriedIds: new Set(nodes.map((n) => n.id)),
      autoLayoutAffine: (id) => nodeWorldAffine(graph, id),
    })!,
  };
}
