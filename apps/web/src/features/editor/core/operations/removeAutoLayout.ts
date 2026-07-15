import type { RemoveAutoLayoutInput, OperationResult } from '@repo/workspace/operations';
import type { NodeId } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';
import { requireGraph, useSceneStore } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

/**
 * Internal logic for removeAutoLayout — pure work, no atomic boundary.
 * Use `removeAutoLayout` (without underscore) from external callers.
 */
export async function _removeAutoLayout(input: RemoveAutoLayoutInput): Promise<OperationResult<{ frameIds: NodeId[] }>> {
  try {
    const graph = requireGraph();
    const scene = useSceneStore.getState();
    const frameIds: NodeId[] = [];
    for (const id of input.nodeIds) {
      const node = graph.getNode(id);
      if (!node || !hasComponent(node, 'children') || node.components.children.layout == null) continue;

      for (const childId of graph.getChildIds(id)) {
        const child = graph.getNode(childId);
        if (child?.components.layoutChild) {
          scene.removeComponent(childId, 'layoutChild');
        }
      }
      scene.updateComponent(id, 'children', { layout: null });
      frameIds.push(id as NodeId);
    }
    return { ok: true, data: { frameIds } };
  } catch (e) {
    return { ok: false, error: { code: 'remove-auto-layout-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/**
 * Canonical removeAutoLayout — multi-target REMOVE. For each input node that
 * is a frame WITH layout: strips per-child `layoutChild` components from all
 * children, then nulls the frame's `children.layout`. Other nodes
 * (primitives, frames without layout, instances) are skipped silently —
 * mirrors `applyAutoLayout`'s idempotency on the opposite axis.
 *
 * Returns frameIds that actually had layout stripped.
 */
export async function removeAutoLayout(input: RemoveAutoLayoutInput): Promise<OperationResult<{ frameIds: NodeId[] }>> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return runWorkspaceAction(doc, 'Remove auto-layout', () => _removeAutoLayout(input));
}
