import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { createNode, hasComponent } from '@repo/engine/nodes';
import { findFrameAtPoint, isInsideComponent } from '@repo/engine/scene';
import { getParentWorldOffset } from '@repo/engine/geometry';

export function createInstance(
  componentSetId: string,
  position: { x: number; y: number },
  variantId?: string,
): string | null {
  const scene = useSceneStore.getState();
  const selection = useSelectionStore.getState();
  const graph = requireGraph();

  const setNode = graph.getNode(componentSetId);
  if (!setNode || !hasComponent(setNode, 'componentSet')) return null;

  const activeVariantId = variantId ?? setNode.components.componentSet.defaultVariantId;
  const variant = graph.getNode(activeVariantId);
  if (!variant) return null;

  const { width, height } = variant.components.transform;

  const instance = createNode('frame', {
    x: position.x,
    y: position.y,
    width,
    height,
  }, {
    fills: { fills: [] },
  });

  // Find parent frame — skip any frame that is part of a component
  const rawFrameId = findFrameAtPoint(graph, position.x, position.y);
  const rawFrame = rawFrameId ? graph.getNode(rawFrameId) : null;
  const frameId = rawFrame
    && !hasComponent(rawFrame, 'componentSet')
    && !hasComponent(rawFrame, 'component')
    && !isInsideComponent(graph, rawFrameId!)
    ? rawFrameId
    : null;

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
    activeVariantId,
  });

  scene.updateNode(instance.id, { name: setNode.name });
  selection.setSelection([instance.id]);
  return instance.id;
}
