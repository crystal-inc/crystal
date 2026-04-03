import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { createNode, hasComponent } from '@repo/engine/nodes';
import { findFrameAtPoint } from '@repo/engine/scene';
import { getParentWorldOffset } from '@repo/engine/geometry';

export function createInstance(
  componentSetId: string,
  position: { x: number; y: number },
): void {
  const scene = useSceneStore.getState();
  const selection = useSelectionStore.getState();
  const graph = scene.graph;

  const setNode = graph.getNode(componentSetId);
  if (!setNode || !hasComponent(setNode, 'componentSet')) return;

  const defaultVariantId = setNode.components.componentSet.defaultVariantId;
  const variant = graph.getNode(defaultVariantId);
  if (!variant) return;

  const { width, height } = variant.components.transform;

  const instance = createNode('frame', {
    x: position.x,
    y: position.y,
    width,
    height,
  }, {
    fills: { fills: [] },
  });

  const frameId = findFrameAtPoint(graph, position.x, position.y);
  if (frameId) {
    const offset = getParentWorldOffset(graph, frameId);
    instance.components.transform.x -= offset.x;
    instance.components.transform.y -= offset.y;
    scene.addNode(instance, frameId);
  } else {
    scene.addNode(instance);
  }

  scene.updateComponent(instance.id, 'instance', {
    mainComponentId: componentSetId,
    activeVariantId: defaultVariantId,
  });

  scene.updateNode(instance.id, { name: setNode.name });
  selection.setSelection([instance.id]);
}
