import { executeOperationAction } from '@/features/editor/core/workspace/workspaceOperationContext';
import type { WorkspaceSceneContext } from '../workspace/workspaceSceneContext';
import type {
  ApplyAutoLayoutInput,
  OperationResult,
} from '@repo/workspace/operations';
import type { NodeId } from '@repo/engine/nodes';
import { getAutoLayoutConfig, hasComponent } from '@repo/engine/nodes';
import { type SceneGraph, type SceneGraphLike } from '@repo/engine/scene';
import {
  autoLayoutPaintOrder,
  hasAutoLayout,
  planAutoLayoutCreation,
  type FlexLayout,
} from '@repo/engine/layout';
import { convertNodeType } from '@repo/engine/operations';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import {
  materializeSceneGeometry,
  type SceneGeometryProjection,
} from '@repo/renderer';
import { _wrapInContainer } from './wrapInContainer';
import { NUDGE_DISTANCE } from './nudgeTargets';
import { eligibleAutoLayoutNodeIds } from './autoLayoutSelectionAction';
import { groupSelectionByParent } from '@repo/engine/selection';

/**
 * Internal logic for applyAutoLayout: pure work, no atomic boundary.
 * Use `applyAutoLayout` (without underscore) from external callers.
 */
export async function _applyAutoLayout(
  input: ApplyAutoLayoutInput,
  graph: SceneGraph = requireGraph(),
  projection?: SceneGeometryProjection,
): Promise<OperationResult<{ frameIds: NodeId[] }>> {
  const eligible = eligibleAutoLayoutNodeIds(
    graph,
    input.nodeIds,
    input.wrapExistingAutoLayout,
  );
  const frameIds: NodeId[] = [];
  for (const scope of groupSelectionByParent(eligible, graph)) {
    const frameId = await applyScope(graph, [...scope.ids], input, projection);
    frameIds.push(frameId);
  }
  return { ok: true, data: { frameIds } };
}

async function applyScope(
  graph: SceneGraph,
  topLevel: NodeId[],
  input: ApplyAutoLayoutInput,
  projection?: SceneGeometryProjection,
): Promise<NodeId> {
  // Instance roots retain source-owned layout and receive an outer wrapper.
  if (topLevel.length === 1) {
    const onlyId = topLevel[0]!;
    let node = graph.getNode(onlyId);
    if (!node) throw new Error('Auto-layout target disappeared');
    const conversionTarget = hasComponent(node, 'instance')
      ? null
      : getAutoLayoutConfig(node).hostConversionTarget;
    if (conversionTarget !== null) {
      if (!convertNodeType(graph, onlyId, conversionTarget)) {
        throw new Error(
          `could not convert ${node.type} to an auto-layout host`,
        );
      }
      node = graph.getNode(onlyId);
      if (!node) throw new Error('converted group not found');
    }
    if (!hasComponent(node, 'instance') && getAutoLayoutConfig(node).hosts) {
      if (hasAutoLayout(node)) {
        if (!input.wrapExistingAutoLayout) {
          return onlyId;
        }
        // Shift+A adds another layout level around an existing host.
        // Continue to the shared wrap branch below.
      } else {
        writeCreationLayout(
          graph,
          onlyId,
          conversionTarget === null ? 'frame' : 'selection',
          input.config,
        );
        materializeSceneGeometry(graph, [onlyId], projection);
        return onlyId;
      }
    }
    // single non-host (primitive, or container like section) → fall through to wrap branch
  }

  const ids = inPaintOrder(graph, topLevel);
  const wrap = await _wrapInContainer({ nodeIds: ids, type: 'frame' }, graph);
  if (!wrap.ok)
    throw new Error(
      wrap.error?.message ?? 'could not wrap auto-layout targets',
    );
  const { containerId } = wrap.data!;
  graph.updateComponent(containerId, 'children', {
    clipContent: false,
  });
  let config = input.config;
  if (ids.length === 1 && !config?.padding) {
    // Expand around the layer so its position in the parent stays unchanged.
    const pad = NUDGE_DISTANCE['big-nudge'];
    const { x, y, width, height } =
      graph.getNode(containerId)!.components.transform;
    graph.updateComponent(
      containerId,
      'transform',
      {
        x: x - pad,
        y: y - pad,
        width: width + 2 * pad,
        height: height + 2 * pad,
      },
      { preserveFractionalTransform: true },
    );
    config = {
      ...config,
      padding: { left: pad, top: pad, right: pad, bottom: pad },
    };
  }
  writeCreationLayout(graph, containerId, 'selection', config);
  materializeSceneGeometry(graph, [containerId], projection);
  return containerId;
}

/**
 * Add layout to each immediate-parent scope in one reversible action.
 * A bare singleton host changes in place; primitives and sibling sets receive
 * an outer wrapper. Existing AL is idempotent unless explicitly wrapped.
 * Expected protected targets are skipped before writes; failures roll back all scopes.
 */
export async function applyAutoLayout(
  input: ApplyAutoLayoutInput,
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
      'Apply auto-layout',
      () => _applyAutoLayout(input, graph, context?.geometryProjection),
      context,
    );
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'apply-auto-layout-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

/**
 * Creation changes only this host and its children's flow order; descendants
 * retain their authored semantics. The engine plan states the rule (nothing
 * visibly moves) and is the same plan the live preview draws.
 */
function writeCreationLayout(
  graph: SceneGraphLike,
  frameId: string,
  source: 'frame' | 'selection',
  overrides?: Partial<FlexLayout>,
): void {
  const frame = graph.getNode(frameId)!;
  const children = graph.getChildIds(frameId).flatMap((id) => {
    const child = graph.getNode(id);
    return child ? [child] : [];
  });
  const plan = planAutoLayoutCreation(frame, children, overrides, source);
  graph.batchUpdate(() => {
    if (plan.childOrder.some((id, index) => id !== children[index]?.id))
      graph.reorderChildren(frameId, plan.childOrder);
    graph.updateComponent(frameId, 'children', { flexLayout: plan.layout });
    for (const [childId, layoutChild] of plan.childLayouts)
      graph.updateComponent(childId, 'layoutChild', layoutChild);
  });
}

/** A wrapper must retain the original stacking, independent of selection order. */
function inPaintOrder(graph: SceneGraphLike, ids: NodeId[]): NodeId[] {
  const lineages = new Map(
    ids.map((id) => [
      id,
      [
        ...graph
          .getAncestors(id)
          .reverse()
          .map((node) => node.id),
        id,
      ],
    ]),
  );
  const indices = new Map<string | null, Map<string, number>>();
  const index = (parentId: string | null, id: string) => {
    let siblings = indices.get(parentId);
    if (!siblings) {
      siblings = new Map(
        autoLayoutPaintOrder(
          parentId ? graph.getNode(parentId) : undefined,
          graph.getChildIds(parentId),
        ).map((childId, position) => [childId, position]),
      );
      indices.set(parentId, siblings);
    }
    return siblings.get(id) ?? 0;
  };
  return [...ids].sort((a, b) => {
    const left = lineages.get(a)!,
      right = lineages.get(b)!;
    for (
      let depth = 0;
      depth < Math.min(left.length, right.length);
      depth += 1
    ) {
      if (left[depth] !== right[depth])
        return (
          index(left[depth - 1] ?? null, left[depth]!) -
          index(right[depth - 1] ?? null, right[depth]!)
        );
    }
    return left.length - right.length;
  });
}
