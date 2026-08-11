import type { SceneGraph } from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine/nodes';
import type { DeltaWireRegistry } from './deltaWireRegistry';

export function isSerializable(_node: BaseNode): boolean {
  return true;
}

export function variantRef(
  graph: SceneGraph,
  registry: DeltaWireRegistry,
  variantId: string,
): number {
  const node = graph.getNode(variantId);
  if (node === undefined || !isSerializable(node)) return 0;
  return registry.intern(variantId);
}
