import { executeOperationAction } from '@/features/editor/core/workspace/workspaceOperationContext';
import type { WorkspaceSceneContext } from '../workspace/workspaceSceneContext';
import type {
  ApplyAutoLayoutInput,
  OperationResult,
} from '@repo/workspace/operations';
import type { NodeId } from '@repo/engine/nodes';
import { getAutoLayoutConfig, hasComponent } from '@repo/engine/nodes';
import { getNodeWorldBounds } from '@repo/engine/geometry';
import {
  filterToTopLevel,
  type SceneGraph,
  type SceneGraphLike,
} from '@repo/engine/scene';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
  autoLayoutPaintOrder,
  hasAutoLayout,
  inferResponsiveAutoLayout,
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

/**
 * Internal logic for applyAutoLayout — pure work, no atomic boundary.
 * Use `applyAutoLayout` (without underscore) from external callers.
 */
export async function _applyAutoLayout(
  input: ApplyAutoLayoutInput,
  graph: SceneGraph = requireGraph(),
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

  // Single-node branching: idempotent ADD on framed-layout, in-place ADD on
  // bare frame, convert group, wrap primitive. Instances were rejected above.
  if (topLevel.length === 1) {
    const onlyId = topLevel[0]!;
    let node = graph.getNode(onlyId);
    if (!node) return { ok: true, data: { frameIds: [] } };
    const conversionTarget = getAutoLayoutConfig(node).hostConversionTarget;
    if (conversionTarget !== null) {
      if (!convertNodeType(graph, onlyId, conversionTarget)) {
        return {
          ok: false,
          error: {
            code: 'convert-failed',
            message: `could not convert ${node.type} to an auto-layout host`,
          },
        };
      }
      node = graph.getNode(onlyId);
      if (!node) {
        return {
          ok: false,
          error: { code: 'not-found', message: 'converted group not found' },
        };
      }
    }
    if (getAutoLayoutConfig(node).hosts) {
      if (hasAutoLayout(node)) {
        if (!input.wrapExistingAutoLayout) {
          return { ok: true, data: { frameIds: [onlyId] } };
        }
        // Shift+A adds another layout level around an existing host.
        // Continue to the shared wrap branch below.
      } else {
        if (hasComponent(node, 'componentSet'))
          preserveOverlappingVariants(graph, onlyId);
        writeResponsiveTree(graph, onlyId, input.config);
        materializeSceneGeometry(graph, [onlyId], projection);
        return { ok: true, data: { frameIds: [onlyId] } };
      }
    }
    // single non-host (primitive, or container like section) → fall through to wrap branch
  }

  // Multi (or single primitive): wrap all top-level nodes in one frame.
  const wrappable = topLevel.filter((id) => {
    const node = graph.getNode(id);
    return node != null && !hasComponent(node, 'instance');
  });
  if (wrappable.length === 0) return { ok: true, data: { frameIds: [] } };

  const ids = inPaintOrder(graph, wrappable);
  const wrap = await _wrapInContainer({ nodeIds: ids, type: 'frame' }, graph);
  if (!wrap.ok) return { ok: false, error: wrap.error! };
  writeResponsiveTree(graph, wrap.data!.containerId, input.config);
  materializeSceneGeometry(graph, [wrap.data!.containerId], projection);
  return { ok: true, data: { frameIds: [wrap.data!.containerId] } };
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
 * Canonical applyAutoLayout — pure ADD semantic. Ensures the given nodes
 * participate in an auto-layout frame. NEVER removes layout.
 *
 * - empty nodeIds                 → no-op
 * - any instance in the set       → rejects the whole operation pre-write
 * - single frame WITH layout      → no-op, unless `wrapExistingAutoLayout`
 *                                   requests a new outer layout frame
 * - single frame WITHOUT layout   → adds layout in place
 * - single primitive              → wraps in new auto-layout frame
 * - multi-selection               → wraps ALL top-level nodes in ONE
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

/** Infer inner content before its parent, keeping the entire resize chain editable. */
function writeResponsiveTree(
  graph: SceneGraphLike,
  rootId: string,
  overrides?: Partial<FlexLayout>,
): void {
  const pending = [rootId];
  const hosts: string[] = [];
  while (pending.length) {
    const id = pending.pop()!;
    const node = graph.getNode(id);
    if (
      !node ||
      hasComponent(node, 'instance') ||
      (id !== rootId &&
        (hasComponent(node, 'componentVariant') ||
          hasComponent(node, 'componentSet')))
    )
      continue;
    if (getAutoLayoutConfig(node).hosts && !hasAutoLayout(node)) hosts.push(id);
    for (const childId of graph.getChildIds(id)) pending.push(childId);
  }
  graph.batchUpdate(() => {
    for (const id of hosts.reverse())
      writeResponsiveLayout(graph, id, id === rootId ? overrides : undefined);
  });
}

/** Infer only in the host's local axes, then install the validated proposal. */
function writeResponsiveLayout(
  graph: SceneGraphLike,
  frameId: string,
  overrides?: Partial<FlexLayout>,
): void {
  const frame = graph.getNode(frameId)!;
  const children = graph.getChildIds(frameId).flatMap((id) => {
    const node = graph.getNode(id);
    return node ? [node] : [];
  });
  const proposal = inferResponsiveAutoLayout(
    frame,
    children,
    overrides?.direction,
  );
  if (!proposal)
    throw new Error('This layout cannot preserve the current geometry');
  if (proposal.childOrder.some((id, index) => id !== children[index]?.id))
    graph.reorderChildren(frameId, proposal.childOrder);
  for (const [id, item] of proposal.items)
    graph.updateComponent(id, 'layoutChild', item);
  for (const [id, autoResize] of proposal.textResize)
    graph.updateComponent(id, 'text', { autoResize });
  writeLayout(graph, frameId, overrides, proposal.layout);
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
