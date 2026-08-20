/**
 * Gesture-presence builders shared by the suites that ask what the canvas is
 * DRAWING mid-gesture.
 *
 * The transports are stated once here because they are not obvious and they are
 * not the same: a drag's x/y are true WORLD positions, while a resize/rotate's
 * are parent-local plus the committed parent offset (see the HYBRID TRANSFORM
 * CONTRACT on `NodeComponentOverride`). Three suites spelling them out by hand
 * is three chances to encode a transport the product does not publish.
 */
import type { TransformComponent } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { GesturePresence } from '../src/core/PresenceProvider';

/** One node's destination in a drag, in the world coordinates a drag speaks. */
export interface DragHold {
  readonly nodeId: string;
  readonly x: number;
  readonly y: number;
}

/**
 * A drag holding each of `holds` at its world `(x, y)`. Every other transform
 * field is the node's committed one, which is what a translation leaves alone.
 *
 * One builder for one and for many, because the number of nodes a drag carries
 * is not a different transport — and a suite that hand-rolled the many-node
 * case would be the fourth chance to encode one the product does not publish.
 */
export function dragPresenceMany(
  graph: SceneGraphLike,
  holds: readonly DragHold[],
): GesturePresence {
  const overrides = new Map<string, { transform: TransformComponent }>();
  for (const { nodeId, x, y } of holds) {
    const transform = graph.getNode(nodeId)?.components.transform;
    overrides.set(nodeId, {
      transform: { ...transform, x, y } as TransformComponent,
    });
  }
  return {
    gestureId: 'test-gesture',
    kind: 'drag',
    nodeIds: holds.map(({ nodeId }) => nodeId),
    overrides,
  };
}

/** A drag holding one node at world `(x, y)`. */
export function dragPresence(
  graph: SceneGraphLike,
  nodeId: string,
  x: number,
  y: number,
): GesturePresence {
  return dragPresenceMany(graph, [{ nodeId, x, y }]);
}

/**
 * A drag-creation sizing `nodeId` into the given box. Every transform field is
 * the target PARENT-LOCAL value — creation's own row of the HYBRID TRANSFORM
 * CONTRACT, and not the world pair a drag speaks.
 */
export function creationPresence(
  nodeId: string,
  transform: Partial<TransformComponent>,
): GesturePresence {
  return {
    gestureId: 'test-gesture',
    kind: 'creation',
    nodeIds: [nodeId],
    overrides: new Map([
      [nodeId, { transform: transform as TransformComponent }],
    ]),
  };
}

/**
 * A box gesture (`resize` / `rotate` / `scale`) holding `nodeId` in the given
 * box. Its x/y are parent-local PLUS the committed parent offset and its
 * rotation is a world angle, so a ROOT node — which is what these suites use —
 * reads them as plain local values.
 */
export function boxGesturePresence(
  kind: Extract<GesturePresence['kind'], 'resize' | 'rotate' | 'scale'>,
  nodeId: string,
  transform: Partial<TransformComponent>,
): GesturePresence {
  return {
    gestureId: 'test-gesture',
    kind,
    nodeIds: [nodeId],
    overrides: new Map([
      [nodeId, { transform: transform as TransformComponent }],
    ]),
  };
}
