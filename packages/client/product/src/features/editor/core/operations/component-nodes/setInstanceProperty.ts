import type {
  OperationResult,
  SetInstancePropertyInput,
} from '@repo/workspace/operations';
import type { BaseNode } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import { getVariantsOf, resolveVariantId } from '@repo/engine/scene';
import {
  useSceneStore,
  requireGraph,
} from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { applyVariantSwitch } from './applyVariantSwitch';

function graphChildren(graph: SceneGraphLike, parentId: string): BaseNode[] {
  return graph
    .getChildIds(parentId)
    .map((id) => graph.getNode(id))
    .filter((n): n is BaseNode => !!n);
}

/**
 * Internal logic for setInstanceProperty — pure work, no atomic boundary.
 * Use `setInstanceProperty` (without underscore) from external callers.
 */
async function _setInstanceProperty(
  input: SetInstancePropertyInput,
): Promise<OperationResult> {
  try {
    const scene = useSceneStore.getState();
    const graph = requireGraph();
    const instance = graph.getNode(input.instanceId);
    if (!instance || !hasComponent(instance, 'instance')) {
      return {
        ok: false,
        error: { code: 'not-instance', message: 'node is not an instance' },
      };
    }

    const setId = instance.components.instance.componentSetId;
    const setNode = graph.getNode(setId);
    if (
      setNode &&
      hasComponent(setNode, 'componentSet') &&
      hasComponent(setNode, 'children')
    ) {
      const defaultVariantId = setNode.components.componentSet.defaultVariantId;
      const variantAxes = setNode.components.componentSet.variantAxes;
      if (variantAxes.some((axis) => axis.id === input.defId)) {
        const variants = getVariantsOf(setId, (id) => graphChildren(graph, id));
        const activeVariant = graph.getNode(
          instance.components.instance.variantId,
        );
        const currentCoordinates =
          activeVariant?.components.componentVariant?.coordinates ?? {};
        const resolved = resolveVariantId(
          variantAxes,
          { ...currentCoordinates, [input.defId]: input.value },
          variants,
          defaultVariantId || instance.components.instance.variantId,
        );
        // Picking an axis value IS switching variants, so it goes through the
        // same write as the manual picker — and it lands in this same
        // transaction, so the swap and the resize are one undo entry.
        applyVariantSwitch(scene, graph, instance, resolved);
        return { ok: true };
      }
    }

    // Typed component properties are independent from variant coordinates and
    // merge per definition id in their nested CRDT map.
    scene.updateComponent(input.instanceId, 'componentProperties', {
      values: { [input.defId]: input.value },
    });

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

export async function setInstanceProperty(
  input: SetInstancePropertyInput,
): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  return runWorkspaceAction(doc, 'Set component property', () =>
    _setInstanceProperty(input),
  );
}
