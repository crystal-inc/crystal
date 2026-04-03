import { useSceneStore } from '@/features/editor/core/stores/scene';
import { hasComponent } from '@repo/engine/nodes';
import { deepCloneSubtree } from '@repo/engine/scene';

export function detachInstance(instanceId: string): void {
  const scene = useSceneStore.getState();
  const graph = scene.graph;
  const instance = graph.getNode(instanceId);
  if (!instance || !hasComponent(instance, 'instance')) return;

  const variantId = instance.components.instance.activeVariantId;
  const variant = graph.getNode(variantId);
  if (!variant || !hasComponent(variant, 'children')) return;

  // Add children component to instance if missing
  if (!hasComponent(graph.getNode(instanceId)!, 'children')) {
    scene.updateComponent(instanceId, 'children', {
      childrenIds: [],
      clipContent: true,
    });
  }

  // Clone variant's children into instance
  for (const childId of variant.components.children.childrenIds) {
    const clones = deepCloneSubtree(graph, childId);
    if (clones.length === 0) continue;

    clones[0]!.parentId = null;
    scene.addNode(clones[0]!, instanceId);
    for (let i = 1; i < clones.length; i++) {
      scene.addNode(clones[i]!, clones[i]!.parentId);
    }
  }

  // Remove instance component
  scene.removeComponent(instanceId, 'instance');
}
