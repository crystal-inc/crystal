import type { NodeId } from '@repo/engine/nodes';
import type { OperationResult } from '@repo/workspace/operations';
import { hasComponent } from '@repo/engine/nodes';
import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { variantSizeToAdopt } from './variantSizeToAdopt';

/**
 * Switch an instance's active variant — the manual variant picker in the
 * component section. Writes `instance.activeVariantId` so the renderer swaps the
 * snapshot. A labeled surface op (mirrors `renameComponentNode` /
 * `setInstanceProperty`) so the switch is ONE undo step rather than an unlabeled
 * raw `updateComponent`.
 *
 * An untouched instance also adopts the incoming variant's SIZE, in this same
 * transaction — see `variantSizeToAdopt` for why, and for the resized instance
 * it deliberately leaves alone.
 */
async function _switchInstanceVariant(
  input: { instanceId: NodeId; variantId: string },
): Promise<OperationResult> {
  try {
    const scene = useSceneStore.getState();
    const graph = requireGraph();
    const instance = graph.getNode(input.instanceId);
    if (!instance || !hasComponent(instance, 'instance')) {
      return { ok: false, error: { code: 'not-instance', message: 'node is not an instance' } };
    }

    const adopted = variantSizeToAdopt(
      graph,
      instance,
      instance.components.instance.activeVariantId,
      input.variantId,
    );

    scene.updateComponent(input.instanceId, 'instance', { activeVariantId: input.variantId });
    if (adopted !== null) {
      scene.updateComponent(input.instanceId, 'transform', adopted);
    }
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'switch-variant-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

export async function switchInstanceVariant(
  input: { instanceId: NodeId; variantId: string },
): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return runWorkspaceAction(doc, 'Switch variant', () => _switchInstanceVariant(input));
}
