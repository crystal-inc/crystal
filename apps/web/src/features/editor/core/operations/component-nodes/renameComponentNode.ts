import type { OperationResult } from '@repo/workspace/operations';
import type { NodeId } from '@repo/engine/nodes';
import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { isComponentSetVariant } from '@repo/engine/scene';
import { syncVariantDefs } from './syncVariantDefs';

/**
 * Rename a single node and, when the node is a component-set VARIANT, keep the
 * set's derived VARIANT-axis defs (`componentPropertyDefs`) in step with the new
 * name — a variant name IS its axis coordinates (`Size=Small, State=Hover`), so
 * a rename can add/remove an axis or a value.
 *
 * The one primitive every single-node rename surface delegates to (the layers
 * panel row, the property-panel name field, the component section) so a variant
 * renamed from ANY of them refreshes the persisted, plugin-visible axis cache.
 * Non-variant nodes just get the plain rename (sync is a no-op).
 */
async function _renameComponentNode(input: { nodeId: NodeId; name: string }): Promise<OperationResult> {
  try {
    const scene = useSceneStore.getState();
    const graph = requireGraph();
    const node = graph.getNode(input.nodeId);
    if (!node) {
      return { ok: false, error: { code: 'not-found', message: 'node not found' } };
    }

    scene.updateNode(input.nodeId, { name: input.name });

    if (isComponentSetVariant(graph, node)) {
      const set = graph.getParent(input.nodeId);
      if (set) syncVariantDefs(graph, set.id);
    }

    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: { code: 'rename-failed', message: e instanceof Error ? e.message : String(e) },
    };
  }
}

export async function renameComponentNode(input: { nodeId: NodeId; name: string }): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return runWorkspaceAction(doc, 'Rename', () => _renameComponentNode(input));
}
