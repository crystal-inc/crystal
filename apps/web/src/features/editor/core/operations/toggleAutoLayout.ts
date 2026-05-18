import type { ToggleAutoLayoutInput, OperationResult } from '@repo/workspace/surface';
import type { NodeId } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';
import { getNodeWorldBounds } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import { inferLayoutFromBounds, sortByPrimaryAxis } from '@repo/engine/layout';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { wrapInContainer } from './wrapInContainer';
import { addAutoLayoutToFrame } from './addAutoLayoutToFrame';
import { removeAutoLayoutFromFrame } from './removeAutoLayoutFromFrame';

/**
 * Canonical toggleAutoLayout — Shift+A semantic. Smart per-cardinality:
 *
 * - empty nodeIds                 → no-op
 * - any instance in the set       → skipped (read-only)
 * - frame WITH layout             → removes layout (toggle off)
 * - frame WITHOUT layout          → adds layout in place (toggle on)
 * - primitive(s)                  → wrap in ONE new auto-layout frame;
 *                                   with 2+ primitives, layout direction +
 *                                   gap inferred from spatial arrangement
 *
 * Returns the frameIds that ended up touched (toggled frames + new wrappers).
 * For pure ADD / pure REMOVE intent (e.g. AI bridge), prefer the direct ops
 * `addAutoLayoutToFrame` / `removeAutoLayoutFromFrame`.
 */
export async function toggleAutoLayout(input: ToggleAutoLayoutInput): Promise<OperationResult<{ frameIds: NodeId[] }>> {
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

    // Single-node branching: in-place toggle for frames, skip instances, wrap primitives.
    if (topLevel.length === 1) {
      const onlyId = topLevel[0]!;
      const node = graph.getNode(onlyId);
      if (!node || hasComponent(node, 'instance')) return { ok: true, data: { frameIds: [] } };
      if (hasComponent(node, 'children')) {
        const hasLayout = node.components.children.layout != null;
        const r = hasLayout
          ? await removeAutoLayoutFromFrame({ frameId: onlyId })
          : await addAutoLayoutToFrame({ frameId: onlyId });
        if (!r.ok) return { ok: false, error: r.error! };
        return { ok: true, data: { frameIds: [onlyId] } };
      }
      // single primitive → fall through to wrap branch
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
    return { ok: false, error: { code: 'toggle-auto-layout-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/** Sort ids along the inferred primary axis and return the matching layout. */
function sortAndInfer(graph: SceneGraphLike, ids: NodeId[]) {
  const bounds = ids.map((id) => getNodeWorldBounds(graph, id));
  const layout = inferLayoutFromBounds(bounds);
  const sorted = sortByPrimaryAxis(ids, (id) => getNodeWorldBounds(graph, id), layout.mode);
  return { ids: sorted as NodeId[], layout };
}
