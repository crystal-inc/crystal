import type { ApplyAutoLayoutInput, OperationResult } from '@repo/workspace/surface';
import type { NodeId } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';
import { getNodeWorldBounds } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import { inferLayoutFromBounds, sortByPrimaryAxis } from '@repo/engine/layout';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { wrapInContainer } from './wrapInContainer';
import { addAutoLayoutToFrame } from './addAutoLayoutToFrame';
import { toggleAutoLayout } from './toggleAutoLayout';

/**
 * Canonical applyAutoLayout — Shift+A semantic. Smart handling per cardinality:
 *
 * - empty nodeIds                  → no-op
 * - single instance                → skipped (read-only)
 * - single frame with children     → toggleAutoLayout in place (on/off)
 * - single primitive               → wrap in new auto-layout frame
 * - multi (any mix, instances skipped) → wrap ALL top-level non-instances in
 *                                    ONE new auto-layout frame, layout
 *                                    direction + gap inferred from the
 *                                    spatial arrangement
 *
 * Returns the frameIds that ended up with auto-layout (in-place toggled
 * frames + any new wrappers). Callers (UI wrapper / AI bridge) update
 * selection from the returned ids if they want.
 */
export async function applyAutoLayout(input: ApplyAutoLayoutInput): Promise<OperationResult<{ frameIds: NodeId[] }>> {
  try {
    const graph = requireGraph();
    const inputSet = new Set(input.nodeIds);

    // Filter to top-level among the input set — drop children of other selected nodes.
    const topLevel = [...inputSet].filter((id) => {
      const node = graph.getNode(id);
      if (!node || !node.parentId) return true;
      return !inputSet.has(node.parentId as NodeId);
    });
    if (topLevel.length === 0) return { ok: true, data: { frameIds: [] } };

    // Single-node branching: toggle frames in place, skip instances, wrap primitives.
    if (topLevel.length === 1) {
      const onlyId = topLevel[0]!;
      const node = graph.getNode(onlyId);
      if (!node || hasComponent(node, 'instance')) return { ok: true, data: { frameIds: [] } };
      if (hasComponent(node, 'children')) {
        const r = await toggleAutoLayout({ frameId: onlyId });
        if (!r.ok) return { ok: false, error: r.error! };
        return { ok: true, data: { frameIds: [onlyId] } };
      }
      // single primitive → fall through to wrap branch below
    }

    // Multi (or single primitive): wrap ALL top-level non-instances in one frame.
    const wrappable = topLevel.filter((id) => {
      const node = graph.getNode(id);
      return node != null && !hasComponent(node, 'instance');
    });
    if (wrappable.length === 0) return { ok: true, data: { frameIds: [] } };

    const { ids, layout } = sortAndInfer(graph, wrappable as NodeId[]);
    const wrap = await wrapInContainer({ nodeIds: ids, type: 'frame' });
    if (!wrap.ok) return { ok: false, error: wrap.error! };
    const layoutResult = await addAutoLayoutToFrame({
      frameId: wrap.data!.containerId,
      config: input.config ?? (layout as unknown as Record<string, unknown>),
    });
    if (!layoutResult.ok) return { ok: false, error: layoutResult.error! };
    return { ok: true, data: { frameIds: [wrap.data!.containerId] } };
  } catch (e) {
    return { ok: false, error: { code: 'apply-auto-layout-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/** Sort ids along the inferred primary axis and return the matching layout. */
function sortAndInfer(graph: SceneGraphLike, ids: NodeId[]) {
  const bounds = ids.map((id) => getNodeWorldBounds(graph, id));
  const layout = inferLayoutFromBounds(bounds);
  const sorted = sortByPrimaryAxis(ids, (id) => getNodeWorldBounds(graph, id), layout.mode);
  return { ids: sorted as NodeId[], layout };
}
