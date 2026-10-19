import { executeOperationAction } from '@/features/editor/core/workspace/workspaceOperationContext';
import type { WorkspaceSceneContext } from '../workspace/workspaceSceneContext';
import type {
  ApplyAutoLayoutInput,
  OperationResult,
} from '@repo/workspace/operations';
import type { NodeId } from '@repo/engine/nodes';
import { getAutoLayoutConfig, hasComponent } from '@repo/engine/nodes';
import { getNodeWorldBounds } from '@repo/engine/geometry';
import { type SceneGraph, type SceneGraphLike } from '@repo/engine/scene';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
  autoLayoutPaintOrder,
  hasAutoLayout,
  inferCurrentLayoutFromBounds,
  isCurrentFlexFlowChild,
  resolveTransformedFlowReservation,
  containerHugFixesFillChildren,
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
import { eligibleAutoLayoutNodeIds } from './autoLayoutSelectionAction';
import { groupSelectionByParent } from '@repo/engine/selection';

/**
 * Internal logic for applyAutoLayout — pure work, no atomic boundary.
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
        if (hasComponent(node, 'componentSet'))
          preserveOverlappingVariants(graph, onlyId);
        writeCreationLayout(graph, onlyId, input.config);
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
  graph.updateComponent(wrap.data!.containerId, 'children', {
    clipContent: false,
  });
  writeCreationLayout(graph, wrap.data!.containerId, input.config, true);
  materializeSceneGeometry(graph, [wrap.data!.containerId], projection);
  return wrap.data!.containerId;
}

function boxesOverlap(
  left: ReturnType<typeof getNodeWorldBounds>,
  right: ReturnType<typeof getNodeWorldBounds>,
): boolean {
  return (
    left.x < right.x + right.width &&
    right.x < left.x + left.width &&
    left.y < right.y + right.height &&
    right.y < left.y + left.height
  );
}

/** Keep the first variant in each overlap cluster in flow; preserve the rest. */
function preserveOverlappingVariants(
  graph: SceneGraphLike,
  componentSetId: NodeId,
): NodeId[] {
  const flow: Array<{
    readonly id: NodeId;
    readonly bounds: ReturnType<typeof getNodeWorldBounds>;
  }> = [];
  for (const id of graph.getChildIds(componentSetId)) {
    const node = graph.getNode(id);
    if (node === undefined) continue;
    const bounds = getNodeWorldBounds(graph, id);
    const isAbsolute = flow.some((candidate) =>
      boxesOverlap(candidate.bounds, bounds),
    );
    if (isAbsolute) {
      graph.updateComponent(id, 'layoutChild', {
        ...(node.components.layoutChild ?? DEFAULT_FLEX_ITEM_LAYOUT),
        participation: 'absolute',
      });
    } else {
      flow.push({ id, bounds });
    }
  }
  return flow.map(({ id }) => id);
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

/** Write the sole current Flex contract onto a frame's children component. */
function writeLayout(
  graph: SceneGraphLike,
  frameId: string,
  overrides?: Partial<FlexLayout>,
  inferred: FlexLayout = DEFAULT_FLEX_LAYOUT,
): void {
  const layout: FlexLayout = {
    ...inferred,
    ...overrides,
    sizing: overrides?.sizing ?? inferred.sizing,
    alignment: overrides?.alignment ?? inferred.alignment,
    distribution: overrides?.distribution ?? inferred.distribution,
    counterAxis: overrides?.counterAxis ?? inferred.counterAxis,
    padding: overrides?.padding ?? inferred.padding,
  };
  graph.updateComponent(frameId, 'children', {
    flexLayout: layout,
  });
}

/** Creation changes only this host; descendants retain their authored semantics. */
function writeCreationLayout(
  graph: SceneGraphLike,
  frameId: string,
  overrides?: Partial<FlexLayout>,
  wrapper = false,
): void {
  const frame = graph.getNode(frameId)!;
  const flow = graph.getChildIds(frameId).flatMap((id) => {
    const child = graph.getNode(id);
    return child && isCurrentFlexFlowChild(child) ? [child] : [];
  });
  const bounds = flow.map((child) =>
    resolveTransformedFlowReservation(child.components.transform),
  );
  const inferred = inferCurrentLayoutFromBounds(
    bounds,
    wrapper
      ? undefined
      : {
          x: 0,
          y: 0,
          width: frame.components.transform.width,
          height: frame.components.transform.height,
        },
    overrides?.direction,
  );
  if (wrapper) {
    inferred.padding = { top: 0, right: 0, bottom: 0, left: 0 };
    if (flow.length > 1) {
      const horizontal = inferred.direction === 'horizontal';
      const axis = horizontal ? 'horizontal' : 'vertical';
      const extent = horizontal ? 'width' : 'height';
      inferred.sizing = { ...inferred.sizing, [axis]: 'fixed' };
      inferred.distribution = { mode: 'between', gap: 0 };
      // Distributed spacing cannot be negative. Preserve the selection extent
      // unless the children need more room even with zero gap.
      const minimum = bounds.reduce((sum, box) => sum + box[extent], 0);
      if (minimum > frame.components.transform[extent])
        graph.updateComponent(
          frameId,
          'transform',
          { [extent]: minimum },
          { preserveFractionalTransform: true },
        );
    }
  }
  writeLayout(graph, frameId, overrides, inferred);
  const layout = graph.getNode(frameId)!.components.children!.flexLayout!;
  // Reuse the last-authored Hug policy; never infer Fill or rewrite text modes.
  for (const axis of ['horizontal', 'vertical'] as const) {
    if (
      layout.sizing[axis] !== 'hug' ||
      !containerHugFixesFillChildren(layout, flow, axis)
    )
      continue;
    for (const child of flow) {
      const item = graph.getNode(child.id)!.components.layoutChild;
      if (item?.sizing[axis] === 'fill')
        graph.updateComponent(child.id, 'layoutChild', {
          ...item,
          sizing: { ...item.sizing, [axis]: 'fixed' },
        });
    }
  }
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
