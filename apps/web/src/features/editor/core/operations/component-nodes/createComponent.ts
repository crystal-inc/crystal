import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { createNode, hasComponent } from '@repo/engine/nodes';
import { isInsideComponent } from '@repo/engine/scene';
import { computeCombinedBounds, getWorldTransform } from '@repo/engine/geometry';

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

  let componentNodeId: string;

  if (topLevel.length === 1) {
    const node = graph.getNode(topLevel[0]!)!;
    if (hasComponent(node, 'children')) {
      // Frame/wrapper — add ComponentComponent in-place
      componentNodeId = node.id;
    } else {
      // Primitive — wrap in transparent frame using store methods
      const bounds = computeCombinedBounds(graph, new Set(topLevel));
      const wrapper = createNode('frame', {
        x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height,
      }, { fills: { fills: [] } });
      scene.addNode(wrapper, node.parentId);
      const world = getWorldTransform(graph, topLevel[0]!);
      scene.moveNode(topLevel[0]!, wrapper.id);
      scene.updateComponent(topLevel[0]!, 'transform', {
        x: world.x - bounds.x, y: world.y - bounds.y,
      });
      componentNodeId = wrapper.id;
    }
  } else {
    // Multiple elements — wrap in transparent frame using store methods
    const bounds = computeCombinedBounds(graph, new Set(topLevel));
    const wrapper = createNode('frame', {
      x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height,
    }, { fills: { fills: [] } });
    const firstNode = graph.getNode(topLevel[0]!);
    scene.addNode(wrapper, firstNode?.parentId ?? null);
    for (const id of topLevel) {
      const world = getWorldTransform(graph, id);
      scene.moveNode(id, wrapper.id);
      scene.updateComponent(id, 'transform', {
        x: world.x - bounds.x, y: world.y - bounds.y,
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
