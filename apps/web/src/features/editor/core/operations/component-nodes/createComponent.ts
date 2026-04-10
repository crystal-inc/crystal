import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { createNode, hasComponent } from '@repo/engine/nodes';
import { isInsideComponent } from '@repo/engine/scene';
import { computeCombinedBounds, getWorldTransform, getParentWorldOffset } from '@repo/engine/geometry';

export function createComponent(): void {
  const scene = useSceneStore.getState();
  const selection = useSelectionStore.getState();
  const graph = scene.graph;

  const selectedIds = [...selection.selectedIds];
  if (selectedIds.length === 0) return;

  // Skip if any selected node is already a component, inside a component, or an instance
  const blocked = selectedIds.some((id) => {
    const node = graph.getNode(id);
    if (!node) return false;
    return hasComponent(node, 'component') || hasComponent(node, 'componentSet') || hasComponent(node, 'instance') || isInsideComponent(graph, id);
  });
  if (blocked) return;

  // Filter to top-level selection (exclude children of selected parents)
  const topLevel = selectedIds.filter((id) => {
    const node = graph.getNode(id);
    if (!node || !node.parentId) return true;
    return !selection.selectedIds.has(node.parentId);
  });

  // A single frame/wrapper can become a component in place — no extra wrapping.
  // Everything else (primitives, multi-selection) is wrapped in a transparent frame.
  const singleFrame = topLevel.length === 1 && hasComponent(graph.getNode(topLevel[0]!)!, 'children');

  let componentNodeId: string;

  if (singleFrame) {
    componentNodeId = topLevel[0]!;
  } else {
    // `computeCombinedBounds` returns world-space coords — convert to the
    // parent's local space before setting the wrapper's transform, otherwise
    // the wrapper is misplaced whenever the parent frame isn't at the origin.
    const bounds = computeCombinedBounds(graph, new Set(topLevel));
    const parentId = graph.getNode(topLevel[0]!)?.parentId ?? null;
    const parentOffset = getParentWorldOffset(graph, parentId);
    const wrapper = createNode('frame', {
      x: bounds.x - parentOffset.x,
      y: bounds.y - parentOffset.y,
      width: bounds.width,
      height: bounds.height,
    }, { fills: { fills: [] } });
    scene.addNode(wrapper, parentId);

    for (const id of topLevel) {
      const world = getWorldTransform(graph, id);
      scene.moveNode(id, wrapper.id);
      scene.updateComponent(id, 'transform', {
        x: world.x - bounds.x,
        y: world.y - bounds.y,
      });
    }
    componentNodeId = wrapper.id;
  }

  // Add ComponentComponent to the component node
  scene.updateComponent(componentNodeId, 'component', { isComponent: true });

  // Create ComponentSet wrapper
  const componentNode = graph.getNode(componentNodeId)!;
  const t = componentNode.components.transform;
  const setNode = createNode('frame', {
    x: t.x,
    y: t.y,
    width: t.width,
    height: t.height,
  }, {
    fills: { fills: [] },
    children: { childrenIds: [], clipContent: false },
  });

  // Insert set at same position as component
  const parentId = componentNode.parentId;
  scene.addNode(setNode, parentId);

  // Move component into set, reset local coords to 0,0
  scene.moveNode(componentNodeId, setNode.id);
  scene.updateComponent(componentNodeId, 'transform', { x: 0, y: 0 });

  // Mark set as ComponentSet + Component
  scene.updateComponent(setNode.id, 'componentSet', { defaultVariantId: componentNodeId });
  scene.updateComponent(setNode.id, 'component', { isComponent: true });

  // Update names
  scene.updateNode(componentNodeId, { name: 'Default' });
  scene.updateNode(setNode.id, { name: componentNode.name !== 'frame' ? componentNode.name : 'Component' });

  // Select the component node
  selection.setSelection([componentNodeId]);
}
