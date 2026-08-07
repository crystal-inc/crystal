import type { OperationResult, SetInstancePropertyInput } from '@repo/workspace/operations';
import type { BaseNode } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import { deriveVariantAxes, getVariantsOf, resolveVariantId } from '@repo/engine/scene';
import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { variantSizeToAdopt } from './variantSizeToAdopt';

function graphChildren(graph: SceneGraphLike, parentId: string): BaseNode[] {
  return graph.getChildIds(parentId)
    .map((id) => graph.getNode(id))
    .filter((n): n is BaseNode => !!n);
}

/**
 * Internal logic for setInstanceProperty — pure work, no atomic boundary.
 * Use `setInstanceProperty` (without underscore) from external callers.
 */
async function _setInstanceProperty(input: SetInstancePropertyInput): Promise<OperationResult> {
  try {
    const scene = useSceneStore.getState();
    const graph = requireGraph();
    const instance = graph.getNode(input.instanceId);
    if (!instance || !hasComponent(instance, 'instance')) {
      return { ok: false, error: { code: 'not-instance', message: 'node is not an instance' } };
    }

    const currentValues = hasComponent(instance, 'componentProperties')
      ? instance.components.componentProperties.values
      : {};
    const nextValues = { ...currentValues, [input.defId]: input.value };

    // Additive write — writeComponentProperties merges per-key into the nested
    // Y.Map, so only the touched def is sent (CP-A composes the rest).
    scene.updateComponent(input.instanceId, 'componentProperties', {
      values: { [input.defId]: input.value },
    });

    // If this def is a VARIANT axis, recompute activeVariantId so the renderer
    // swaps the snapshot. BOOLEAN/TEXT/INSTANCE_SWAP just store the value — they
    // take effect via the (later) renderer rework.
    const setId = instance.components.instance.mainComponentId;
    const setNode = graph.getNode(setId);
    if (setNode && hasComponent(setNode, 'componentSet') && hasComponent(setNode, 'children')) {
      const defaultVariantId = setNode.components.componentSet.defaultVariantId;
      const variantAxes = deriveVariantAxes(setId, (id) => graphChildren(graph, id), defaultVariantId);
      if (variantAxes.some((d) => d.id === input.defId)) {
        const variants = getVariantsOf(setId, (id) => graphChildren(graph, id));
        const resolved = resolveVariantId(
          variantAxes,
          nextValues,
          variants,
          defaultVariantId || instance.components.instance.activeVariantId,
        );
        // Picking an axis value IS switching variants, so it owes the same
        // answer about size as the manual picker — and it lands in this same
        // transaction, so the swap and the resize are one undo entry.
        const adopted = variantSizeToAdopt(
          graph,
          instance,
          instance.components.instance.activeVariantId,
          resolved,
        );
        scene.updateComponent(input.instanceId, 'instance', { activeVariantId: resolved });
        if (adopted !== null) {
          scene.updateComponent(input.instanceId, 'transform', adopted);
        }
      }
    }

    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'set-instance-property-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

export async function setInstanceProperty(input: SetInstancePropertyInput): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return runWorkspaceAction(doc, 'Set component property', () => _setInstanceProperty(input));
}
