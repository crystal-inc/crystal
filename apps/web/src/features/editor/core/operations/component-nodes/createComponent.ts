import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { hasComponent } from '@repo/engine/nodes';
import { isInsideComponent } from '@repo/engine/scene';
import { wrapInFrame } from '@/features/editor/core/operations/wrapInFrame';
import { applyComponentSetWrapFlags } from '@/features/editor/core/operations/component-nodes/wrapVariantInComponentSet';

export async function createComponent(): Promise<void> {
  const scene = useSceneStore.getState();
  const selection = useSelectionStore.getState();
  const graph = requireGraph();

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

  // A single frame/wrapper becomes a component in place — no extra wrapping.
  // Everything else (primitives, multi-selection) is wrapped via wrapInFrame.
  const singleFrame = topLevel.length === 1 && hasComponent(graph.getNode(topLevel[0]!)!, 'children');
  let componentNodeId: string;
  if (singleFrame) {
    componentNodeId = topLevel[0]!;
  } else {
    const wrapResult = await wrapInFrame({ nodeIds: topLevel });
    if (!wrapResult.ok) return;
    componentNodeId = wrapResult.data!.frameId;
  }
  const componentName = graph.getNode(componentNodeId)!.name;

  // Wrap in a ComponentSet FIRST — the variant must NOT have its `component`
  // flag yet, otherwise the hierarchy rule "variants can only live inside a
  // ComponentSet" blocks the moveNode inside wrapInFrame (the wrapper doesn't
  // have `componentSet` flag at that point).
  const setResult = await wrapInFrame({ nodeIds: [componentNodeId] });
  if (!setResult.ok) return;
  const setId = setResult.data!.frameId;
  applyComponentSetWrapFlags(scene, setId, componentNodeId);

  scene.updateNode(componentNodeId, { name: 'Default' });
  scene.updateNode(setId, { name: componentName !== 'frame' ? componentName : 'Component' });

  selection.setSelection([componentNodeId]);
}
