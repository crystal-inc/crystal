import { requireGraph, useSceneStore } from '@/features/editor/core/stores/scene';

/**
 * Removes the LayoutConfig from a frame and strips per-child `layoutChild`
 * components from all its children. Used by both the property-panel "remove
 * auto layout" button and the Shift+A toggle when applied to an existing
 * auto-layout frame.
 */
export function removeAutoLayoutFromFrame(frameId: string): void {
  const graph = requireGraph();
  const scene = useSceneStore.getState();
  const node = graph.getNode(frameId);
  if (!node?.components.children) return;

  for (const childId of node.components.children.childrenIds) {
    const child = graph.getNode(childId);
    if (child?.components.layoutChild) {
      scene.removeComponent(childId, 'layoutChild');
    }
  }
  scene.updateComponent(frameId, 'children', { layout: null });
}
