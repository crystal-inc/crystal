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

/**
 * A drag holding `nodeId` at world `(x, y)`. Every other transform field is the
 * node's committed one, which is what a translation leaves alone.
 */
export function dragPresence(
  graph: SceneGraphLike,
  nodeId: string,
  x: number,
  y: number,
): GesturePresence {
  const transform = graph.getNode(nodeId)?.components.transform;
  return {
    gestureId: 'test-gesture',
    kind: 'drag',
    nodeIds: [nodeId],
    overrides: new Map([
      [nodeId, { transform: { ...transform, x, y } as TransformComponent }],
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
