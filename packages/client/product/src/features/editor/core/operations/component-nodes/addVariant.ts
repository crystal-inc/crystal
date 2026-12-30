import {
  assignNumberedNodeNames,
  writeVariantProperties,
} from '@repo/engine/operations';
import type { WorkspaceSceneContext } from '../../workspace/workspaceSceneContext';
import type { OperationResult } from '@repo/workspace/operations';
import type { NodeId } from '@repo/engine/nodes';
import {
  useSceneStore,
  requireGraph,
} from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { executeOperationAction } from '@/features/editor/core/workspace/workspaceOperationContext';
import { hasComponent } from '@repo/engine/nodes';
import { deepCloneSubtree } from '@repo/engine/scene';
import { identityForAddedVariant } from './variantProperties';

/**
 * Internal logic for addVariant: pure work, no atomic boundary.
 * Use `addVariant` (without underscore) from external callers.
 */
async function _addVariant(
  input: { setId: NodeId },
  context?: WorkspaceSceneContext,
): Promise<OperationResult<{ variantId: NodeId }>> {
  const scene = context?.graph ?? useSceneStore.getState();
  const graph = context?.graph ?? requireGraph();
  const setNode = graph.getNode(input.setId);
  if (
    !setNode ||
    !hasComponent(setNode, 'componentSet') ||
    !hasComponent(setNode, 'children')
  ) {
    return {
      ok: false,
      error: {
        code: 'not-component-set',
        message: 'node is not a component set',
      },
    };
  }

  const variantIds = graph.getChildIds(input.setId);
  const lastVariantId = variantIds[variantIds.length - 1];
  if (!lastVariantId) {
    return {
      ok: false,
      error: {
        code: 'no-variants',
        message: 'component set has no variants',
      },
    };
  }

  const clones = deepCloneSubtree(graph, lastVariantId, 'variant');
  if (clones.length === 0) {
    return {
      ok: false,
      error: { code: 'clone-failed', message: 'could not clone variant' },
    };
  }

  const clonedVariant = clones[0]!;
  clonedVariant.name = 'Variant';
  assignNumberedNodeNames(graph, clones);
  const identity = identityForAddedVariant(graph, {
    setId: input.setId,
    sourceVariantId: lastVariantId,
    name: clonedVariant.name,
  });
  if (identity) {
    clonedVariant.components.componentVariant = {
      coordinates: identity.coordinates,
    };
    clonedVariant.name = identity.name;
  }

  const lastVariant = graph.getNode(lastVariantId);
  if (lastVariant) {
    const lastT = lastVariant.components.transform;
    clonedVariant.components.transform = {
      ...clonedVariant.components.transform,
      x: lastT.x + lastT.width + 20,
      y: lastT.y,
    };
  }

  clonedVariant.parentId = input.setId;
  scene.addNode(clonedVariant, input.setId);
  for (let i = 1; i < clones.length; i++) {
    scene.addNode(clones[i]!, clones[i]!.parentId);
  }
  if (identity)
    writeVariantProperties(
      graph,
      input.setId,
      identity.axes,
      new Map([
        ...identity.valuesByVariantId,
        [clonedVariant.id, identity.coordinates],
      ]),
    );
  // SceneGeometrySystem refits the component set on the next frame.

  return { ok: true, data: { variantId: clonedVariant.id as NodeId } };
}

export async function addVariant(
  input: { setId: NodeId },
  context?: WorkspaceSceneContext,
): Promise<OperationResult<{ variantId: NodeId }>> {
  const doc = context?.doc ?? getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  try {
    // An error leaves through the action, which takes back what was written.
    return await executeOperationAction(
      doc,
      'Add variant',
      () => _addVariant(input, context),
      context,
    );
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'add-variant-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}
