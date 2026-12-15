import type { ResolvedInstanceLayerTarget } from './resolvedInstanceTree';
import type { SceneGraphLike } from './SceneGraphLike';
import type { SceneTarget } from './targets';

/**
 * THE lock rule. A lock protects a layer from accidental changes ON THE
 * CANVAS, and it is inherited: a locked layer and every layer inside it cannot
 * be pointed at, clicked, picked by its name label, marquee-selected, dragged
 * or nudged there. Selecting it from the Layers panel and editing its
 * properties stay allowed, because those are deliberate; the property decision
 * (`resolveTargetEditDecision`) therefore never consults a lock.
 *
 * Every canvas gate asks this one question: `hitTest`'s `'pass-through'`
 * skips a locked layer's whole subtree, which is the same rule walked from the
 * top down.
 */
export function isLockedOnCanvas(
  graph: Pick<SceneGraphLike, 'getNode'>,
  nodeId: string,
): boolean {
  for (
    let current = graph.getNode(nodeId);
    current;
    current = current.parentId ? graph.getNode(current.parentId) : undefined
  )
    if (current.components.appearance.locked) return true;
  return false;
}

/**
 * The lock rule for a selection target. A logical layer inside an instance is
 * held by the instance node's own lock chain in the graph; the layers' own
 * locks (authored in the main component) are answered from the resolved tree
 * by {@link instanceLayersLockedOnCanvas}.
 */
export function isTargetLockedOnCanvas(
  graph: Pick<SceneGraphLike, 'getNode'>,
  target: SceneTarget,
): boolean {
  return isLockedOnCanvas(
    graph,
    target.kind === 'node' ? target.nodeId : target.instanceId,
  );
}

/**
 * The layers of one resolved instance that a lock inside the instance holds:
 * a layer whose resolved appearance is locked (the main component's lock, which
 * every instance shows) and everything inside it. Layers arrive parents first,
 * so one forward pass answers the inherited part. The instance node's own lock
 * chain is the graph's, through {@link isLockedOnCanvas}.
 */
export function instanceLayersLockedOnCanvas(
  layers: readonly ResolvedInstanceLayerTarget[],
): ReadonlySet<ResolvedInstanceLayerTarget> {
  const locked = new Set<ResolvedInstanceLayerTarget>();
  let lockedKeys: Set<number> | undefined;
  for (const layer of layers) {
    if (
      layer.node.components.appearance.locked ||
      lockedKeys?.has(layer.occurrenceParentKey)
    ) {
      (lockedKeys ??= new Set()).add(layer.occurrenceKey);
      locked.add(layer);
    }
  }
  return locked;
}
