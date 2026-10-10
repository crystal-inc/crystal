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
  hasAutoLayout,
  inferCurrentLayoutFromBounds,
  sortByPrimaryAxis,
  type FlexLayout,
} from '@repo/engine/layout';
import {
  convertNodeType,
  prepareWrapInContainer,
} from '@repo/engine/operations';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import {
  materializeSceneGeometry,
  materializePreparedContainerWrap,
  SceneGeometryProjection,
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
        const layoutChildIds = hasComponent(node, 'componentSet')
          ? preserveOverlappingVariants(graph, onlyId)
          : graph.getChildIds(onlyId);
        const childBounds = layoutChildIds.map((childId) =>
          getNodeWorldBounds(graph, childId),
        );
        writeLayout(
          graph,
          onlyId,
          input.config,
          inferCurrentLayoutFromBounds(
            childBounds,
            getNodeWorldBounds(graph, onlyId),
            input.config?.direction,
          ),
        );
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

  const { ids, layout } = sortAndInfer(
    graph,
    wrappable,
    input.config?.direction,
  );
  const layoutProjection = projection ?? new SceneGeometryProjection();
  const prepared = SceneGeometryProjection.hasCanonicalDefaultStages(
    layoutProjection,
  )
    ? prepareWrapInContainer(graph, ids, 'frame')
    : undefined;
  if (prepared !== undefined) {
    if (prepared === null) {
      return {
        ok: false,
        error: { code: 'wrap-failed', message: 'no nodes to wrap' },
      };
    }
    const container = prepared.container;
    materializePreparedContainerWrap(
      prepared,
      {
        ...container,
        components: {
          ...container.components,
          children: {
            ...container.components.children!,
            flexLayout: layoutConfig(input.config, layout),
          },
        },
      },
      layoutProjection,
    );
    return { ok: true, data: { frameIds: [container.id] } };
  }

  const wrap = await _wrapInContainer({ nodeIds: ids, type: 'frame' }, graph);
  if (!wrap.ok) return { ok: false, error: wrap.error! };
  writeLayout(graph, wrap.data!.containerId, input.config, layout);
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
    return await runWorkspaceAction(
      doc,
      'Apply auto-layout',
      () => _applyAutoLayout(input, graph, context?.geometryProjection),
      context?.captureSelection,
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
  graph.updateComponent(frameId, 'children', {
    flexLayout: layoutConfig(overrides, inferred),
  });
}

function layoutConfig(
  overrides: Partial<FlexLayout> | undefined,
  inferred: FlexLayout,
): FlexLayout {
  return {
    ...inferred,
    ...overrides,
    sizing: overrides?.sizing ?? inferred.sizing,
    alignment: overrides?.alignment ?? inferred.alignment,
    distribution: overrides?.distribution ?? inferred.distribution,
    counterAxis: overrides?.counterAxis ?? inferred.counterAxis,
    padding: overrides?.padding ?? inferred.padding,
  };
}

/** Sort ids along the inferred primary axis and return the matching layout. */
function sortAndInfer(
  graph: SceneGraphLike,
  ids: NodeId[],
  preferredDirection?: FlexLayout['direction'],
) {
  const bounds = ids.map((id) => getNodeWorldBounds(graph, id));
  const boundsById = new Map(ids.map((id, index) => [id, bounds[index]!]));
  const layout = inferCurrentLayoutFromBounds(
    bounds,
    undefined,
    preferredDirection,
  );
  const sorted = sortByPrimaryAxis(
    ids,
    (id) => boundsById.get(id)!,
    layout.direction,
  );
  return { ids: sorted as NodeId[], layout };
}
