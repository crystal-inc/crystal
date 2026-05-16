import type { CreateComponentInput, OperationResult } from '@repo/workspace/surface';
import type { NodeId } from '@repo/engine/nodes';
import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
import { hasComponent } from '@repo/engine/nodes';
import { isInsideComponent } from '@repo/engine/scene';
import { wrapInFrame } from '@/features/editor/core/operations/wrapInFrame';
import { applyComponentSetWrapFlags } from '@/features/editor/core/operations/component-nodes/wrapVariantInComponentSet';

export async function createComponent(
  input: CreateComponentInput,
): Promise<OperationResult<{ setId: NodeId; variantIds: NodeId[] }>> {
  try {
    const scene = useSceneStore.getState();
    const graph = requireGraph();

    const selectedIds = [...input.nodeIds];
    if (selectedIds.length === 0) {
      return { ok: false, error: { code: 'no-selection', message: 'no nodes selected' } };
    }

    // Skip if any selected node is already a component, inside a component, or an instance
    const blocked = selectedIds.some((id) => {
      const node = graph.getNode(id);
      if (!node) return false;
      return hasComponent(node, 'component') || hasComponent(node, 'componentSet') || hasComponent(node, 'instance') || isInsideComponent(graph, id);
    });
    if (blocked) {
      return { ok: false, error: { code: 'blocked', message: 'selection contains component or instance nodes' } };
    }

    // Filter to top-level selection (exclude children of selected parents)
    const selectedSet = new Set(selectedIds);
    const topLevel = selectedIds.filter((id) => {
      const node = graph.getNode(id);
      if (!node || !node.parentId) return true;
      return !selectedSet.has(node.parentId);
    });

    // A single frame/wrapper becomes a component in place — no extra wrapping.
    // Everything else (primitives, multi-selection) is wrapped via wrapInFrame.
    const singleFrame = topLevel.length === 1 && hasComponent(graph.getNode(topLevel[0]!)!, 'children');
    let componentNodeId: string;
    if (singleFrame) {
      componentNodeId = topLevel[0]!;
    } else {
      const wrapResult = await wrapInFrame({ nodeIds: topLevel });
      if (!wrapResult.ok) {
        return { ok: false, error: wrapResult.error };
      }
      componentNodeId = wrapResult.data!.frameId;
    }
    const componentName = graph.getNode(componentNodeId)!.name;

    // Wrap in a ComponentSet FIRST — the variant must NOT have its `component`
    // flag yet, otherwise the hierarchy rule "variants can only live inside a
    // ComponentSet" blocks the moveNode inside wrapInFrame (the wrapper doesn't
    // have `componentSet` flag at that point).
    const setResult = await wrapInFrame({ nodeIds: [componentNodeId] });
    if (!setResult.ok) {
      return { ok: false, error: setResult.error };
    }
    const setId = setResult.data!.frameId;
    applyComponentSetWrapFlags(scene, setId, componentNodeId);

    scene.updateNode(componentNodeId, { name: 'Default' });
    scene.updateNode(setId, { name: componentName !== 'frame' ? componentName : 'Component' });

    const variantIds = [...graph.getChildIds(setId)] as NodeId[];
    return { ok: true, data: { setId: setId as NodeId, variantIds } };
  } catch (e) {
    return {
      ok: false,
      error: { code: 'create-component-failed', message: e instanceof Error ? e.message : String(e) },
    };
  }
}
