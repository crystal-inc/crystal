import type { CreateComponentInput, OperationResult } from '@repo/workspace/surface';
import type { NodeId } from '@repo/engine/nodes';
import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
import { hasComponent, getComponentSystemConfig } from '@repo/engine/nodes';
import { isInsideComponent } from '@repo/engine/scene';
import { wrapInContainer } from '@repo/engine/operations';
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

    // Atomic gating: reject the WHOLE op if ANY selected node is ineligible.
    // Partial component creation (some nodes wrapped, others skipped) would
    // produce surprising results — better to fail upfront with a clear code.
    for (const id of selectedIds) {
      const node = graph.getNode(id);
      if (!node) continue;
      if (!getComponentSystemConfig(node).componentable) {
        return { ok: false, error: { code: 'not-componentable', message: `Node of type '${node.type}' cannot be a component` } };
      }
      if (hasComponent(node, 'component') || hasComponent(node, 'componentSet')) {
        return { ok: false, error: { code: 'already-component', message: 'selection contains an existing component node' } };
      }
      if (hasComponent(node, 'instance')) {
        return { ok: false, error: { code: 'is-instance', message: 'selection contains an instance' } };
      }
      if (isInsideComponent(graph, id)) {
        return { ok: false, error: { code: 'inside-component', message: 'selection contains nodes inside a component' } };
      }
    }

    // Filter to top-level selection (exclude children of selected parents)
    const selectedSet = new Set(selectedIds);
    const topLevel = selectedIds.filter((id) => {
      const node = graph.getNode(id);
      if (!node || !node.parentId) return true;
      return !selectedSet.has(node.parentId);
    });

    // A single frame/wrapper becomes a component in place — no extra wrapping.
    // Everything else (primitives, multi-selection) is wrapped via wrapInContainer.
    const singleFrame = topLevel.length === 1 && hasComponent(graph.getNode(topLevel[0]!)!, 'children');
    const componentNodeId = singleFrame ? topLevel[0]! : wrapInContainer(graph, topLevel, 'frame')!;
    const componentName = graph.getNode(componentNodeId)!.name;

    // Wrap in a ComponentSet FIRST — the variant must NOT have its `component`
    // flag yet, otherwise the hierarchy rule "variants can only live inside a
    // ComponentSet" blocks the moveNode inside wrapInContainer (the wrapper doesn't
    // have `componentSet` flag at that point).
    const setId = wrapInContainer(graph, [componentNodeId], 'frame')!;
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
