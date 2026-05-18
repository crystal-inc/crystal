import type { ToggleAutoLayoutInput, OperationResult } from '@repo/workspace/surface';
import type { NodeId } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { applyAutoLayout } from './applyAutoLayout';
import { removeAutoLayoutFromFrame } from './removeAutoLayoutFromFrame';

/**
 * Canonical toggleAutoLayout — Shift+A semantic. Thin dispatcher over
 * `applyAutoLayout` (ADD) and `removeAutoLayoutFromFrame` (REMOVE) based on
 * the current state of each selected node.
 *
 * Per top-level non-instance node:
 *  - frame WITH layout    → `removeAutoLayoutFromFrame` (toggle off)
 *  - everything else      → batched into one `applyAutoLayout` call (toggle on)
 *
 * The "everything else" branch goes through ONE `applyAutoLayout` invocation
 * so primitives + bare frames get wrapped together when the toggle-on subset
 * has more than one node (matches Shift+A on multi-selection).
 *
 * Returns the frameIds touched (toggled-off frames + newly added/wrapped).
 */
export async function toggleAutoLayout(input: ToggleAutoLayoutInput): Promise<OperationResult<{ frameIds: NodeId[] }>> {
  try {
    const graph = requireGraph();
    const inputSet = new Set(input.nodeIds);

    const topLevel = [...inputSet].filter((id) => {
      const node = graph.getNode(id);
      if (!node || !node.parentId) return true;
      return !inputSet.has(node.parentId as NodeId);
    });
    if (topLevel.length === 0) return { ok: true, data: { frameIds: [] } };

    const toRemove: NodeId[] = [];
    const toApply: NodeId[] = [];
    for (const id of topLevel) {
      const node = graph.getNode(id);
      if (!node || hasComponent(node, 'instance')) continue;
      if (hasComponent(node, 'children') && node.components.children.layout != null) {
        toRemove.push(id as NodeId);
      } else {
        toApply.push(id as NodeId);
      }
    }

    const frameIds: NodeId[] = [];
    for (const id of toRemove) {
      const r = await removeAutoLayoutFromFrame({ frameId: id });
      if (!r.ok) return { ok: false, error: r.error! };
      frameIds.push(id);
    }
    if (toApply.length > 0) {
      const r = await applyAutoLayout({ nodeIds: toApply, config: input.config });
      if (!r.ok) return r;
      frameIds.push(...r.data!.frameIds);
    }
    return { ok: true, data: { frameIds } };
  } catch (e) {
    return { ok: false, error: { code: 'toggle-auto-layout-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}
