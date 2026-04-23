import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
import { hasComponent } from '@repo/engine/nodes';
import { deepCloneSubtree } from '@repo/engine/scene';

export function detachInstance(instanceId: string): void {
  const scene = useSceneStore.getState();
  const graph = requireGraph();
  const instance = graph.getNode(instanceId);
  if (!instance || !hasComponent(instance, 'instance')) return;

  const variantId = instance.components.instance.activeVariantId;
  const variant = graph.getNode(variantId);
  if (!variant || !hasComponent(variant, 'children')) return;

  const variantChildrenIds = [...variant.components.children.childrenIds];

  // Give the node a children bag so it can act as a regular frame.
  if (!hasComponent(graph.getNode(instanceId)!, 'children')) {
    scene.updateComponent(instanceId, 'children', {
      childrenIds: [],
      clipContent: true,
    });
  }

  // Drop the `instance` flag — the node is now a plain frame and can
  // accept children through the normal hierarchy rules.
  scene.removeComponent(instanceId, 'instance');

  // Clone the variant's children into the frame.
  for (const childId of variantChildrenIds) {
    const clones = deepCloneSubtree(graph, childId);
    if (clones.length === 0) continue;

    clones[0]!.parentId = null;
    scene.addNode(clones[0]!, instanceId);
    for (let i = 1; i < clones.length; i++) {
      scene.addNode(clones[i]!, clones[i]!.parentId);
    }
  }
}
