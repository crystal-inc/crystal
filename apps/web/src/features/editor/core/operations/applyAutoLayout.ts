import type { ApplyAutoLayoutInput, OperationResult } from '@repo/workspace/operations';
import type { NodeId } from '@repo/engine/nodes';
import { getAutoLayoutConfig, hasComponent } from '@repo/engine/nodes';
import { getNodeWorldBounds } from '@repo/engine/geometry';
import { filterToTopLevel, type SceneGraphLike } from '@repo/engine/scene';
import {
  DEFAULT_LAYOUT_CONFIG,
  hasAutoLayout,
  inferLayoutFromBounds,
  sortByPrimaryAxis,
  type LayoutConfig,
} from '@repo/engine/layout';
import { requireGraph, useSceneStore } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { _wrapInContainer } from './wrapInContainer';

/**
 * Internal logic for applyAutoLayout — pure work, no atomic boundary.
 * Use `applyAutoLayout` (without underscore) from external callers.
 */
export async function _applyAutoLayout(input: ApplyAutoLayoutInput): Promise<OperationResult<{ frameIds: NodeId[] }>> {
  try {
    const graph = requireGraph();
    const topLevel = filterToTopLevel(graph, input.nodeIds);
    if (topLevel.length === 0) return { ok: true, data: { frameIds: [] } };

    // Single-node branching: idempotent ADD on framed-layout, in-place ADD on
    // bare frame, wrap primitive, skip instance.
    if (topLevel.length === 1) {
      const onlyId = topLevel[0]!;
      const node = graph.getNode(onlyId);
      if (!node || hasComponent(node, 'instance')) return { ok: true, data: { frameIds: [] } };
      if (getAutoLayoutConfig(node).hosts) {
        if (hasAutoLayout(node)) {
          // Idempotent: already auto-layouted.
          return { ok: true, data: { frameIds: [onlyId] } };
        }
        writeLayout(onlyId, input.config);
        return { ok: true, data: { frameIds: [onlyId] } };
      }
      // single non-host (primitive, or container like section) → fall through to wrap branch
    }

    // Multi (or single primitive): wrap ALL top-level non-instances in one frame.
    const wrappable = topLevel.filter((id) => {
      const node = graph.getNode(id);
      return node != null && !hasComponent(node, 'instance');
    });
    if (wrappable.length === 0) return { ok: true, data: { frameIds: [] } };

    const { ids, layout } = sortAndInfer(graph, wrappable);
    const wrap = await _wrapInContainer({ nodeIds: ids, type: 'frame' });
    if (!wrap.ok) return { ok: false, error: wrap.error! };
    writeLayout(wrap.data!.containerId, (input.config as Partial<LayoutConfig> | undefined) ?? layout);
    return { ok: true, data: { frameIds: [wrap.data!.containerId] } };
  } catch (e) {
    return { ok: false, error: { code: 'apply-auto-layout-failed', message: e instanceof Error ? e.message : String(e) } };
  }
}

/**
 * Canonical applyAutoLayout — pure ADD semantic. Ensures the given nodes
 * participate in an auto-layout frame. NEVER removes layout.
 *
 * - empty nodeIds                 → no-op
 * - any instance in the set       → skipped (read-only)
 * - single frame WITH layout      → no-op (idempotent — already applied)
 * - single frame WITHOUT layout   → adds layout in place
 * - single primitive              → wraps in new auto-layout frame
 * - multi-selection               → wraps ALL top-level non-instances in ONE
 *                                   new auto-layout frame; layout direction +
 *                                   gap inferred from spatial arrangement
 *
 * Returns the frameIds that ended up with auto-layout (existing frames left
 * alone in idempotent case, or new wrappers).
 *
 * Use this when intent is "make these nodes auto-layouted". For toggle
 * semantic (add ↔ remove based on current state), use `toggleAutoLayout`.
 * For multi REMOVE, use `removeAutoLayout`.
 */
export async function applyAutoLayout(input: ApplyAutoLayoutInput): Promise<OperationResult<{ frameIds: NodeId[] }>> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return runWorkspaceAction(doc, 'Apply auto-layout', () => _applyAutoLayout(input));
}

/** Write a `LayoutConfig` (defaults + overrides) onto a frame's `children` component. */
function writeLayout(frameId: string, overrides?: Partial<LayoutConfig>): void {
  useSceneStore.getState().updateComponent(frameId, 'children', {
    layout: { ...DEFAULT_LAYOUT_CONFIG, ...overrides },
  });
}

/** Sort ids along the inferred primary axis and return the matching layout. */
function sortAndInfer(graph: SceneGraphLike, ids: NodeId[]) {
  const bounds = ids.map((id) => getNodeWorldBounds(graph, id));
  const layout = inferLayoutFromBounds(bounds);
  const sorted = sortByPrimaryAxis(ids, (id) => getNodeWorldBounds(graph, id), layout.mode);
  return { ids: sorted as NodeId[], layout };
}
