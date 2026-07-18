import type { ToggleAutoLayoutInput, OperationResult } from '@repo/workspace/operations';
import type { NodeId } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';
import { filterToTopLevel } from '@repo/engine/scene';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { _applyAutoLayout } from './applyAutoLayout';
import { _removeAutoLayout } from './removeAutoLayout';

/**
 * Internal logic for toggleAutoLayout — pure work, no atomic boundary.
 * Use `toggleAutoLayout` (without underscore) from external callers.
 */
async function _toggleAutoLayout(input: ToggleAutoLayoutInput): Promise<OperationResult<{ frameIds: NodeId[] }>> {
  try {
    const graph = requireGraph();
    const topLevel = filterToTopLevel(graph, input.nodeIds);
    if (topLevel.length === 0) return { ok: true, data: { frameIds: [] } };

    const toRemove: NodeId[] = [];
    const toApply: NodeId[] = [];
    for (const id of topLevel) {
      const node = graph.getNode(id);
      if (!node || hasComponent(node, 'instance')) continue;
      if (hasComponent(node, 'children') && node.components.children.layout != null) {
        toRemove.push(id);
      } else {
        toApply.push(id);
      }
    }

    const frameIds: NodeId[] = [];
    if (toRemove.length > 0) {
      const r = await _removeAutoLayout({ nodeIds: toRemove });
      if (!r.ok) return { ok: false, error: r.error! };
      frameIds.push(...r.data!.frameIds);
    }
    if (toApply.length > 0) {
      const r = await _applyAutoLayout({ nodeIds: toApply, config: input.config });
      if (!r.ok) return r;
      frameIds.push(...r.data!.frameIds);
    }
    return { ok: true, data: { frameIds } };
  } catch (e) {
    return { ok: false, error: { code: 'toggle-auto-layout-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/**
 * Canonical toggleAutoLayout — Shift+A semantic. Thin dispatcher over
 * `applyAutoLayout` (ADD) and `removeAutoLayout` (REMOVE) based on the
 * current state of each selected node.
 *
 * Per top-level non-instance node:
 *  - frame WITH layout    → `removeAutoLayout` (toggle off)
 *  - everything else      → batched into one `applyAutoLayout` call (toggle on)
 *
 * Returns the frameIds touched (toggled-off frames + newly added/wrapped).
 */
export async function toggleAutoLayout(input: ToggleAutoLayoutInput): Promise<OperationResult<{ frameIds: NodeId[] }>> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return runWorkspaceAction(doc, 'Toggle auto-layout', () => _toggleAutoLayout(input));
}
