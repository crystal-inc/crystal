import type { BaseNode, NodeId } from '@repo/engine/nodes';
import type { OperationResult } from '@repo/workspace/operations';
import { hasComponent } from '@repo/engine/nodes';
import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

/**
 * Whether this instance is still exactly the size the variant it is LEAVING
 * says, which is what "the user never resized it" looks like in the document.
 *
 * Nothing propagates a component's size to its instances, so an instance's box
 * is otherwise indistinguishable from one the user chose. A switch is the one
 * moment where both variants are in hand and the question has an answer.
 */
function matchesVariantSize(instance: BaseNode, variant: BaseNode | undefined): boolean {
  if (variant === undefined) return false;
  const own = instance.components.transform;
  const theirs = variant.components.transform;
  return own.width === theirs.width && own.height === theirs.height;
}

/**
 * Switch an instance's active variant — the manual variant picker in the
 * component section. Writes `instance.activeVariantId` so the renderer swaps the
 * snapshot. A labeled surface op (mirrors `renameComponentNode` /
 * `setInstanceProperty`) so the switch is ONE undo step rather than an unlabeled
 * raw `updateComponent`.
 *
 * An untouched instance also adopts the incoming variant's SIZE. Variants of one
 * component can be drawn at different sizes, and leaving the old box behind
 * would both misdraw the instance and make it report a `size` override the user
 * never made. A RESIZED instance keeps its own size: that one IS the user's
 * answer, and a switch must not discard it.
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

    const outgoing = graph.getNode(instance.components.instance.activeVariantId);
    const incoming = graph.getNode(input.variantId);

    scene.updateComponent(input.instanceId, 'instance', { activeVariantId: input.variantId });

    if (incoming !== undefined && matchesVariantSize(instance, outgoing)) {
      const { width, height } = incoming.components.transform;
      scene.updateComponent(input.instanceId, 'transform', { width, height });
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
