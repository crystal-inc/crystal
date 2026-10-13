import type {
  ToggleAutoLayoutInput,
  OperationResult,
} from '@repo/workspace/operations';
import type { SceneGeometryProjection } from '@repo/renderer';
import type { WorkspaceSceneContext } from '../workspace/workspaceSceneContext';
import type { NodeId } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';
import { filterToTopLevel, type SceneGraph } from '@repo/engine/scene';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { executeOperationAction } from '@/features/editor/core/workspace/workspaceOperationContext';
import { _applyAutoLayout } from './applyAutoLayout';
import { _removeAutoLayout } from './removeAutoLayout';

/**
 * Internal logic for toggleAutoLayout — pure work, no atomic boundary.
 * Use `toggleAutoLayout` (without underscore) from external callers.
 */
async function _toggleAutoLayout(
  input: ToggleAutoLayoutInput,
  graph: SceneGraph,
  projection?: SceneGeometryProjection,
): Promise<OperationResult<{ frameIds: NodeId[] }>> {
  const topLevel = filterToTopLevel(graph, input.nodeIds);
  if (topLevel.length === 0) return { ok: true, data: { frameIds: [] } };
  if (
    topLevel.some((id) => {
      const node = graph.getNode(id);
      return node !== undefined && hasComponent(node, 'instance');
    })
  ) {
    return {
      ok: false,
      error: {
        code: 'restricted-by-instance',
        message: 'Instance layout structure is owned by its component source',
      },
    };
  }

  const toRemove: NodeId[] = [];
  const toApply: NodeId[] = [];
  for (const id of topLevel) {
    const node = graph.getNode(id);
    if (!node) continue;
    if (
      hasComponent(node, 'children') &&
      node.components.children.flexLayout != null
    ) {
      toRemove.push(id);
    } else {
      toApply.push(id);
    }
  }

  // The toggle operation follows the property panel's common-contract rule. A
  // mixed selection has no single reversible intent: removing one subgroup
  // while wrapping the other would silently combine two destructive commands.
  // Reject before either operation receives a graph it could mutate.
  if (toRemove.length > 0 && toApply.length > 0) {
    return {
      ok: false,
      error: {
        code: 'mixed-auto-layout-state',
        message:
          'The selection does not share one Auto Layout add/remove operation',
      },
    };
  }

  const frameIds: NodeId[] = [];
  if (toRemove.length > 0) {
    const r = await _removeAutoLayout({ nodeIds: toRemove }, graph, projection);
    if (!r.ok) return { ok: false, error: r.error! };
    frameIds.push(...r.data!.frameIds);
  }
  if (toApply.length > 0) {
    const r = await _applyAutoLayout(
      {
        nodeIds: toApply,
        config: input.config,
      },
      graph,
      projection,
    );
    if (!r.ok) return r;
    frameIds.push(...r.data!.frameIds);
  }
  return { ok: true, data: { frameIds } };
}

/**
 * Programmatic toggleAutoLayout. Thin dispatcher over
 * `applyAutoLayout` (ADD) and `removeAutoLayout` (REMOVE) based on the
 * current state of each selected node.
 *
 * The top-level selection must share one common operation. Mixed laid-out and
 * non-laid-out roots reject before writes, matching the property panel.
 * Per top-level non-instance node:
 *  - frame WITH layout    → `removeAutoLayout` (toggle off)
 *  - everything else      → batched into one `applyAutoLayout` call (toggle on)
 *
 * Returns the frameIds touched (toggled-off frames + newly added/wrapped).
 */
export async function toggleAutoLayout(
  input: ToggleAutoLayoutInput,
  context?: WorkspaceSceneContext,
): Promise<OperationResult<{ frameIds: NodeId[] }>> {
  const doc = context?.doc ?? getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  try {
    const graph = context?.graph ?? requireGraph();
    return await executeOperationAction(
      doc,
      'Toggle auto-layout',
      () => _toggleAutoLayout(input, graph, context?.geometryProjection),
      context,
    );
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'toggle-auto-layout-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}
