import type { WorkspaceSceneContext } from '../../workspace/workspaceSceneContext';
import type { NodeId } from '@repo/engine/nodes';
import type { OperationResult } from '@repo/workspace/operations';
import { hasComponent } from '@repo/engine/nodes';
import { createSwitchVariantIntent } from '@repo/engine/operations';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { commitEditIntents } from '@/features/editor/core/workspace/semanticEdits';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';

/**
 * Switch an instance's active variant — the manual variant picker in the
 * component section. Writes `instance.variantId` so the renderer swaps the
 * snapshot. A labeled surface op (mirrors `renameComponentNode` /
 * `setInstanceProperty`) so the switch is ONE undo step rather than an unlabeled
 * raw `updateComponent`.
 *
 * Engine's semantic switch planner adopts an incoming natural size only when
 * the instance does not already own its box, and filters descendant overrides
 * by stable logical path in the same transaction.
 */
export async function switchInstanceVariant(
  input: {
    instanceId: NodeId;
    variantId: string;
  },
  context?: WorkspaceSceneContext,
): Promise<OperationResult> {
  if (!(context?.doc ?? getCurrentDoc())) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  try {
    const graph = context?.graph ?? requireGraph();
    const instance = graph.getNode(input.instanceId);
    if (!instance || !hasComponent(instance, 'instance')) {
      return {
        ok: false,
        error: { code: 'not-instance', message: 'node is not an instance' },
      };
    }

    await commitEditIntents(
      'Switch variant',
      [
        createSwitchVariantIntent(
          { kind: 'node', nodeId: input.instanceId },
          input.variantId,
        ),
      ],
      graph,
      context?.doc,
      context?.captureSelection,
    );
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
