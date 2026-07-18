import type { OperationResult } from '@repo/workspace/operations';
import type { NodeId } from '@repo/engine/nodes';
import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { hasComponent } from '@repo/engine/nodes';
import { deepCloneSubtree } from '@repo/engine/scene';

/**
 * Internal logic for detachInstance — pure work, no atomic boundary.
 * Use `detachInstance` (without underscore) from external callers.
 */
async function _detachInstance(
  input: { instanceId: NodeId },
): Promise<OperationResult> {
  try {
    const scene = useSceneStore.getState();
    const graph = requireGraph();
    const instance = graph.getNode(input.instanceId);
    if (!instance || !hasComponent(instance, 'instance')) {
      return { ok: false, error: { code: 'not-instance', message: 'node is not an instance' } };
    }

    const variantId = instance.components.instance.activeVariantId;
    const variant = graph.getNode(variantId);
    if (!variant || !hasComponent(variant, 'children')) {
      return { ok: false, error: { code: 'no-variant', message: 'active variant not found' } };
    }

    const variantChildrenIds = [...graph.getChildIds(variantId)];

    // Give the node a children bag so it can act as a regular frame.
    if (!hasComponent(graph.getNode(input.instanceId)!, 'children')) {
      scene.updateComponent(input.instanceId, 'children', {
        clipContent: true,
      });
    }

    // Drop the `instance` flag — the node is now a plain frame and can
    // accept children through the normal hierarchy rules.
    scene.removeComponent(input.instanceId, 'instance');

    // Clone the variant's children into the frame.
    for (const childId of variantChildrenIds) {
      const clones = deepCloneSubtree(graph, childId);
      if (clones.length === 0) continue;

      clones[0]!.parentId = null;
      scene.addNode(clones[0]!, input.instanceId);
      for (let i = 1; i < clones.length; i++) {
        scene.addNode(clones[i]!, clones[i]!.parentId);
      }
    }

    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: { code: 'detach-instance-failed', message: e instanceof Error ? e.message : String(e) },
    };
  }
}

export async function detachInstance(
  input: { instanceId: NodeId },
): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return runWorkspaceAction(doc, 'Detach instance', () => _detachInstance(input));
}
