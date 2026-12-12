import type { WorkspaceSceneContext } from '../workspace/workspaceSceneContext';
import type {
  RemoveAutoLayoutInput,
  OperationResult,
} from '@repo/workspace/operations';
import type { SceneGraph } from '@repo/engine/scene';
import type { NodeId } from '@repo/engine/nodes';
import { hasComponent, resolveTargetEditDecision } from '@repo/engine/nodes';
import {
  autoLayoutPaintOrder,
  itemLayoutWithoutAutoLayout,
} from '@repo/engine/layout';
import {
  materializeSceneGeometry,
  type SceneGeometryProjection,
} from '@repo/renderer';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { executeOperationAction } from '@/features/editor/core/workspace/workspaceOperationContext';

/**
 * Internal logic for removeAutoLayout: pure work, no atomic boundary.
 * Use `removeAutoLayout` (without underscore) from external callers.
 */
export async function _removeAutoLayout(
  input: RemoveAutoLayoutInput,
  graph: SceneGraph = requireGraph(),
  projection?: SceneGeometryProjection,
): Promise<OperationResult<{ frameIds: NodeId[] }>> {
  const scene = graph;
  if (
    input.nodeIds.some((id) => {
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
  const frameIds: NodeId[] = [];
  for (const id of input.nodeIds) {
    const node = graph.getNode(id);
    if (
      !node ||
      !resolveTargetEditDecision({ node }).enabled ||
      !hasComponent(node, 'children') ||
      node.components.children.flexLayout == null
    )
      continue;

    const flexLayout = node.components.children.flexLayout;
    if (flexLayout) {
      materializeSceneGeometry(graph, [id], projection);
    }

    // Without Flex the structural list becomes the painter list. Materialize
    // its current effective order before dropping first-on-top compensation.
    graph.reorderChildren(
      id,
      autoLayoutPaintOrder(node, graph.getChildIds(id)),
    );
    for (const childId of graph.getChildIds(id)) {
      const item = graph.getNode(childId)?.components.layoutChild;
      if (!item) continue;
      const kept = itemLayoutWithoutAutoLayout(item);
      if (kept) scene.updateComponent(childId, 'layoutChild', kept);
      else scene.removeComponent(childId, 'layoutChild');
    }
    scene.updateComponent(id, 'children', {
      flexLayout: null,
    });
    frameIds.push(id as NodeId);
  }
  return { ok: true, data: { frameIds } };
}

/**
 * Canonical removeAutoLayout: multi-target REMOVE. For each input node that
 * is a frame WITH layout: materializes the solved geometry (nothing moves),
 * reduces each child's `layoutChild` to what outlives the flow (min/max and
 * Absolute; Fill/Hug become Fixed, see `itemLayoutWithoutAutoLayout`), then
 * nulls the frame's current Flex slot. Other nodes
 * (primitives and frames without layout) are skipped silently; an instance
 * rejects the whole operation before any write:
 * mirrors `applyAutoLayout`'s idempotency on the opposite axis.
 *
 * Returns frameIds that actually had layout stripped.
 */
export async function removeAutoLayout(
  input: RemoveAutoLayoutInput,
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
      'Remove auto-layout',
      () => _removeAutoLayout(input, graph, context?.geometryProjection),
      context,
    );
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'remove-auto-layout-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}
