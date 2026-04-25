import type { SceneGraphLike } from '@repo/engine/scene';
import { hasComponent } from '@repo/engine/nodes';
import {
  parseBindingTargetKey,
  targetCollectionLocator,
} from '@repo/engine/variables';

/**
 * Remove a variable binding from a node by its binding key.
 *
 * If no bindings remain after removal, the `variableBindings` component is
 * removed entirely. If the binding addressed a collection item
 * (fill/stroke/effect) AND that item has no remaining bindings referencing
 * its `referenceId`, the item's `referenceId` is cleared — we only want an
 * id on the item for as long as something is bound to it.
 */
export function unbindVariable(
  graph: SceneGraphLike,
  nodeId: string,
  bindingKey: string,
): void {
  const node = graph.getNode(nodeId);
  if (!node || !hasComponent(node, 'variableBindings')) return;

  const { [bindingKey]: _removed, ...rest } = node.components.variableBindings.bindings;

  if (Object.keys(rest).length === 0) {
    graph.removeComponent(nodeId, 'variableBindings');
  } else {
    graph.updateComponent(nodeId, 'variableBindings', { bindings: rest });
  }

  clearOrphanReferenceId(graph, nodeId, bindingKey, rest);
}

/**
 * When the removed binding pointed at a collection item, strip the item's
 * `referenceId` unless another binding still references the same id.
 */
function clearOrphanReferenceId(
  graph: SceneGraphLike,
  nodeId: string,
  removedKey: string,
  remaining: Record<string, unknown>,
): void {
  const target = safeParse(removedKey);
  const loc = target ? targetCollectionLocator(target) : null;
  if (!target || !loc) return;

  // Another binding on the same item keeps the referenceId alive.
  const prefix = `${target.kind}:${loc.itemKey}:`;
  if (Object.keys(remaining).some((k) => k.startsWith(prefix))) return;

  const idx = graph.findCollectionItemIndex(nodeId, loc.collection, loc.itemKey);
  if (idx < 0) return;

  graph.clearCollectionItemField(nodeId, loc.collection, idx, 'referenceId');
}

function safeParse(key: string): ReturnType<typeof parseBindingTargetKey> | null {
  try { return parseBindingTargetKey(key); } catch { return null; }
}
