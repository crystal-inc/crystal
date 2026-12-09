import {
  boundsFromPoints,
  invertAffine,
  mapAffinePoint,
  mapAffineVector,
  type Affine2D,
  type Bounds,
  type Point,
} from '@repo/engine/geometry';
import {
  canonicalizeFlexState,
  createRuntimeFlexState,
  isCurrentFlexFlowChild,
  resolveFlexLayout,
  resolveTransformedFlowReservation,
  type FlexLayout,
  type FlexLayoutResolution,
} from '@repo/engine/layout';
import {
  getParentingConfig,
  isInertContainer,
  type BaseNode,
} from '@repo/engine/nodes';
import { getSnapTarget } from '@repo/engine/snapping';
import {
  visitSceneHierarchy,
  nodeClipContainsPoint,
  type SceneGraphLike,
} from '@repo/engine/scene';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import { canvasLayoutChildren } from '../../core/arrivalStaging/canvasLayoutChildren';
import type { ArrivalStagingRead } from '../../core/arrivalStaging/types';
import {
  createEffectiveTransformFrame,
  projectAuthoredEditNode,
  resolveEffectiveWorldAffine,
} from '../../core/effectiveTransform';
import { effectiveSceneGraph } from '../../rendering/helpers/effectiveSceneGraph';
import {
  autoLayoutSlotBefore,
  classifyAutoLayoutLines,
  resolveAutoLayoutInsertionSlot,
  resolveAutoLayoutReorderSlot,
  resolveAutoLayoutStructuralIndex,
} from '../../rendering/helpers/autoLayoutInsertion';
import {
  insertionSegment,
  prepareInsertionSegments,
  type AutoLayoutCanvasInput,
  type AutoLayoutCanvasSegment,
} from './autoLayoutCanvasGeometry';

export interface AutoLayoutInsertionPreview {
  readonly parentId: string;
  readonly flowSlot: number;
  readonly structuralIndex: number;
  readonly segment: AutoLayoutCanvasSegment;
  readonly enteringParent?: true;
}

interface AutoLayoutInsertionChoice extends AutoLayoutInsertionPreview {
  /** Visible flow order at the time the slot was chosen. */
  readonly flowIds: readonly string[];
}

// Context lifetime bounds this transient channel; gestures own its terminal clear.
// Chrome reads the exact published decision without running insertion policy.
const previews = new WeakMap<SharedEngineContext, AutoLayoutInsertionPreview>();
export function publishAutoLayoutInsertion(
  context: SharedEngineContext,
  preview: AutoLayoutInsertionPreview | null,
): void {
  if (preview) previews.set(context, preview);
  else if (!previews.delete(context)) return;
  context.requestRender();
}
export function readAutoLayoutInsertion(
  context: SharedEngineContext,
): AutoLayoutInsertionPreview | null {
  const preview = previews.get(context);
  return preview &&
    canInsertAutoLayoutChild(
      effectiveSceneGraph(context.state.getGraph(), context.localScene),
      preview.parentId,
      context.staging,
    )
    ? preview
    : null;
}

/** A held insertion depends on the visible flow children of its target.
 * The gesture owns the placement; only its affected decision is replayed. */
export function watchAutoLayoutInsertion(
  context: SharedEngineContext,
  getParent: () => string | null,
  refresh: (parentId: string) => void,
): () => void {
  return (
    context.staging?.subscribeStaging?.((roots) => {
      const parent = getParent();
      if (parent === null || context.staging?.isStaged(parent)) return;
      if (roots !== undefined) {
        const ancestors = context.state.getGraph().getAncestors(parent);
        let affected = false;
        for (const root of roots) {
          if (
            root === parent ||
            context.localScene.getEffectiveParentId(root) === parent ||
            ancestors.some(({ id }) => id === root)
          ) {
            affected = true;
            break;
          }
        }
        if (!affected) return;
      }
      refresh(parent);
    }) ?? (() => {})
  );
}

export function canInsertAutoLayoutChild(
  graph: SceneGraphLike,
  parentId: string,
  staging?: Pick<ArrivalStagingRead, 'isStaged'>,
): boolean {
  if (staging?.isStaged(parentId)) return false;
  const node = graph.getNode(parentId);
  return (
    !!node?.components.children?.flexLayout &&
    [node, ...graph.getAncestors(parentId)].every(
      (ancestor) =>
        !staging?.isStaged(ancestor.id) &&
        ancestor.components.appearance.visible &&
        !ancestor.components.appearance.locked &&
        !ancestor.components.instance,
    )
  );
}

export function autoLayoutWorldAffine(
  context: SharedEngineContext,
  graph: SceneGraphLike,
  parentId: string,
) {
  return resolveEffectiveWorldAffine(
    graph,
    context.worldTransformCache,
    parentId,
    createEffectiveTransformFrame(context.presence.getLocalPresence()),
  );
}

interface CanvasInsertionTargetOptions {
  readonly pointTolerance?: number;
  readonly excluded?: Pick<ReadonlySet<string>, 'has'>;
  readonly accepts?: (node: BaseNode, graph: SceneGraphLike) => boolean;
  readonly blocked?: (id: string) => boolean;
  /** During a reorder, test this container as a unit and skip its descendants. */
  readonly reorderContainer?: string | null;
  /**
   * The caller's `excluded` set contains every node its own gesture presence
   * overrides, so those overrides cannot contribute a candidate.
   */
  readonly excludesPresence?: boolean;
  /** Candidates moved or grown by a transient layout solve since indexing. */
  readonly projectedCandidates?: (bounds: Bounds) => readonly string[];
}

/** Query possible containers spatially, then retain the original depth/stack
 * traversal and exact geometry policy among those candidates. */
export function findCanvasInsertionTarget(
  context: SharedEngineContext,
  graph: SceneGraphLike,
  point: Point,
  options: CanvasInsertionTargetOptions = {},
): string | null {
  // Edits that landed after the index was stamped (a peer or an agent writing
  // between frames) leave every other entry exact: search the index and visit
  // the changed subtrees live, as previews are below.
  const indexed = context.insertionIndexGraph === context.state.getGraph();
  const changed =
    indexed && context.insertionIndexVersion !== graph.getVersion()
      ? (context.insertionIndexChanges?.() ?? null)
      : null;
  const index =
    indexed && (context.insertionIndexVersion === graph.getVersion() || changed)
      ? context.insertionIndex
      : null;
  const pointWindow = {
    x: point.x - (options.pointTolerance ?? 0),
    y: point.y - (options.pointTolerance ?? 0),
    width: 2 * (options.pointTolerance ?? 0),
    height: 2 * (options.pointTolerance ?? 0),
  };
  const candidates = index ? new Set(index.search(pointWindow)) : null;
  const staging = context.staging;
  if (candidates && options.projectedCandidates) {
    for (const id of options.projectedCandidates(pointWindow))
      candidates.add(id);
  }
  // Call-local derived transforms share one presence snapshot and resolve each
  // ancestor once across every candidate and clipping check in this query.
  const presence = context.presence.getLocalPresence();
  const frame = createEffectiveTransformFrame(presence);
  const worldAffine = (id: string) =>
    resolveEffectiveWorldAffine(graph, context.worldTransformCache, id, frame);
  if (candidates) {
    const overlaps = (bounds: Bounds, query: Bounds): boolean =>
      bounds.x <= query.x + query.width &&
      bounds.x + bounds.width >= query.x &&
      bounds.y <= query.y + query.height &&
      bounds.y + bounds.height >= query.y;
    const seen = new Set<string>();
    const liveChildren = (id: string): readonly string[] | void => {
      if (seen.has(id) || options.excluded?.has(id) || staging?.isStaged(id))
        return;
      seen.add(id);
      const node = graph.getNode(id);
      if (!node) return;
      if (getParentingConfig(node).acceptsChildren) {
        const effective = projectAuthoredEditNode(
          graph,
          context.worldTransformCache,
          node,
          presence,
          frame,
        );
        const { width, height } = effective.components.transform;
        const affine = worldAffine(id);
        const bounds = boundsFromPoints([
          mapAffinePoint(affine, { x: 0, y: 0 }),
          mapAffinePoint(affine, { x: width, y: 0 }),
          mapAffinePoint(affine, { x: width, y: height }),
          mapAffinePoint(affine, { x: 0, y: height }),
        ]);
        if (overlaps(bounds, pointWindow)) candidates.add(id);
      }
      return graph.getChildIds(id);
    };
    const visitLive = (id: string): void => {
      if (!seen.has(id) && !options.excluded?.has(id))
        visitSceneHierarchy([id], liveChildren);
    };
    // Visit each source lazily. `visitLive` already deduplicates and excludes
    // subtrees, so materializing a union of thousands of drag overrides only
    // to discard those excluded ids repeats work on every pointer sample.
    // Derived background geometry is already in the index (it holds settled
    // bounds); only previews can move a container away from its entry.
    for (const id of changed ?? []) visitLive(id);
    const previews = { normalOnly: true } as const;
    for (const id of context.localScene.overriddenIds(previews)) visitLive(id);
    for (const id of context.localScene.reparentedIds(previews)) visitLive(id);
    for (const id of context.localScene.ghostSubtreeRoots()) visitLive(id);
    // A caller that excludes every node its presence overrides has nothing to
    // find there; skipping the walk keeps this query independent of how many
    // nodes a drag carries.
    if (presence && options.excludesPresence !== true)
      for (const id of presence.overrides.keys()) visitLive(id);
  }
  const path = candidates === null ? null : new Set<string>();
  if (path && candidates) {
    for (const id of candidates) {
      if (options.excluded?.has(id)) continue;
      let current: string | null = id;
      while (current && !path.has(current)) {
        const node = graph.getNode(current);
        if (!node) break;
        path.add(current);
        current = node.parentId;
      }
    }
  }
  if (path?.size === 0) return null;
  // Enter a candidate from the front of the paint stack. Test the candidate
  // itself only after its unclipped children have had their chance.
  const pending: (string | BaseNode)[] = [...graph.getRootIds()];
  while (pending.length) {
    const next = pending.pop()!;
    if (typeof next === 'string') {
      const id = next;
      if ((path && !path.has(id)) || staging?.isStaged(id)) continue;
      const authored = graph.getNode(id);
      const node =
        authored &&
        projectAuthoredEditNode(
          graph,
          context.worldTransformCache,
          authored,
          presence,
          frame,
        );
      if (
        !node ||
        options.excluded?.has(id) ||
        options.blocked?.(id) ||
        !node.components.appearance.visible ||
        node.components.appearance.locked ||
        node.components.instance
      )
        continue;
      if (id === options.reorderContainer) {
        if (
          getParentingConfig(node).acceptsChildren &&
          !isInertContainer(node) &&
          nodeClipContainsPoint(node, worldAffine(id), point) &&
          options.accepts?.(node, graph) !== false
        )
          return id;
        continue;
      }
      pending.push(node);
      if (
        node.components.children?.clipContent !== true ||
        nodeClipContainsPoint(node, worldAffine(id), point)
      ) {
        for (const child of graph.getChildIds(id)) pending.push(child);
      }
      continue;
    }
    const node = next;
    const id = node.id;
    const { width, height } = node.components.transform;
    if (!getParentingConfig(node).acceptsChildren || isInertContainer(node))
      continue;
    const tolerance =
      options.pointTolerance &&
      !node.components.children?.flexLayout &&
      getSnapTarget(graph, id)?.kind === 'frame'
        ? options.pointTolerance
        : 0;
    if (tolerance === 0) {
      if (
        nodeClipContainsPoint(node, worldAffine(id), point) &&
        options.accepts?.(node, graph) !== false
      )
        return id;
      continue;
    }
    let local: Point;
    try {
      local = mapAffinePoint(invertAffine(worldAffine(id)), point);
    } catch {
      continue;
    }
    if (
      local.x >= -tolerance &&
      local.y >= -tolerance &&
      local.x <= width + tolerance &&
      local.y <= height + tolerance &&
      options.accepts?.(node, graph) !== false
    )
      return id;
  }
  return null;
}

/** A solved child order to project instead of the drawn one, e.g. a drag's
 * reflow with the carried items already in their slot. */
export interface AutoLayoutInsertionLayout {
  readonly children: readonly BaseNode[];
  readonly resolution: FlexLayoutResolution;
}

/**
 * The parent's canvas input for insertion. By default it solves the drawn
 * children only for Wrap membership and excludes dragged reservations AFTER
 * that read; an explicit `layout` supplies both order and flow positions.
 */
export function autoLayoutInsertionInput(
  context: SharedEngineContext,
  parentId: string,
  {
    excluded = new Set(),
    layout,
    settledGraph,
  }: {
    readonly pointTolerance?: number;
    readonly excluded?: ReadonlySet<string>;
    readonly layout?: AutoLayoutInsertionLayout;
    /** Geometry already settled for the structural preview, as on the wire. */
    readonly settledGraph?: SceneGraphLike;
  } = {},
): AutoLayoutCanvasInput | null {
  const graph =
    settledGraph ??
    effectiveSceneGraph(context.state.getGraph(), context.localScene);
  if (!canInsertAutoLayoutChild(graph, parentId, context.staging)) return null;
  const presence = settledGraph ? null : context.presence.getLocalPresence();
  const frame = createEffectiveTransformFrame(presence);
  const node = projectAuthoredEditNode(
    graph,
    context.worldTransformCache,
    graph.getNode(parentId)!,
    presence,
    frame,
  );
  const children =
    layout?.children ??
    canvasLayoutChildren(
      graph.getChildIds(parentId).flatMap((id) => {
        const child = graph.getNode(id);
        return child
          ? [
              excluded.has(id)
                ? child
                : projectAuthoredEditNode(
                    graph,
                    context.worldTransformCache,
                    child,
                    presence,
                    frame,
                  ),
            ]
          : [];
      }),
      context.staging,
    );
  const resolved =
    layout?.resolution ??
    solveDrawnLayout(
      node,
      children,
      graph.getParent(parentId)?.components.children?.flexLayout ?? null,
    );
  if (!resolved) return null;
  const flow = children.filter(isCurrentFlexFlowChild);
  let offset = 0;
  const lineItemCounts = resolved.stats.lines
    .map((line) => {
      const count = flow
        .slice(offset, offset + line.itemCount)
        .filter((child) => !excluded.has(child.id)).length;
      offset += line.itemCount;
      return count;
    })
    .filter((count) => count > 0);
  return {
    node,
    worldAffine: resolveEffectiveWorldAffine(
      graph,
      context.worldTransformCache,
      parentId,
      frame,
    ),
    items: flow
      .filter((child) => !excluded.has(child.id))
      .map((child) => ({
        id: child.id,
        ...resolveTransformedFlowReservation(
          (layout ? resolved.items.get(child.id) : undefined) ??
            child.components.transform,
        ),
      })),
    lineItemCounts,
  };
}

function solveDrawnLayout(
  node: BaseNode,
  children: readonly BaseNode[],
  parentLayout: FlexLayout | null,
): FlexLayoutResolution | null {
  const authored = createRuntimeFlexState(
    node,
    children,
    { surface: 'canvas-insertion', revision: 'crystal-flex-1' },
    undefined,
    undefined,
    parentLayout,
  );
  if (!authored) return null;
  const canonical = canonicalizeFlexState(authored);
  if (canonical.diagnostics.length || canonical.truncatedDiagnosticCount)
    return null;
  const resolved = resolveFlexLayout(canonical.state);
  return resolved.diagnostics.length ? null : resolved;
}

export function chooseAutoLayoutInsertion(
  context: SharedEngineContext,
  parentId: string,
  point: Point,
  excluded: ReadonlySet<string> = new Set(),
) {
  return (
    prepareAutoLayoutInsertion(context, parentId, excluded)?.(point) ?? null
  );
}

/** Prepare the geometry once when it belongs to a stable structural preview. */
export function prepareAutoLayoutInsertion(
  context: SharedEngineContext,
  parentId: string,
  excluded: ReadonlySet<string> = new Set(),
  settledGraph?: SceneGraphLike,
): ((point: Point) => AutoLayoutInsertionChoice | null) | null {
  const input = autoLayoutInsertionInput(context, parentId, {
    excluded,
    settledGraph,
  });
  if (!input) return null;
  let toLocal: Affine2D;
  try {
    toLocal = invertAffine(input.worldAffine);
  } catch {
    return null;
  }
  const layout = input.node.components.children!.flexLayout!;
  const graph =
    settledGraph ??
    effectiveSceneGraph(context.state.getGraph(), context.localScene);
  const childIds = graph
    .getChildIds(parentId)
    .filter((id) => !excluded.has(id));
  const flowIds = input.items.map(({ id }) => id);
  const segmentAt = prepareInsertionSegments(input);
  if (!segmentAt) return null;
  return (point) => {
    const local = mapAffinePoint(toLocal, point);
    const slot = resolveAutoLayoutInsertionSlot(
      input.items,
      local.x,
      local.y,
      layout.direction,
      layout.wrap,
      input.lineItemCounts,
    );
    const structuralIndex = resolveAutoLayoutStructuralIndex(
      childIds,
      flowIds,
      slot.index,
    );
    const segment = segmentAt(slot);
    return segment
      ? { parentId, flowSlot: slot.index, flowIds, structuralIndex, segment }
      : null;
  };
}

/** Use the settled order rather than the drag's reflow to read travel between slots. */
export function prepareAutoLayoutReorderSlot(
  parent: BaseNode | undefined,
  children: readonly BaseNode[],
  parentLayout: FlexLayout | null,
):
  | ((
      carried: ReadonlySet<string>,
      worldDelta: Point,
      parentAffine: Affine2D,
    ) => number | null)
  | null {
  const layout = parent?.components.children?.flexLayout;
  if (!parent || !layout) return null;
  const resolution = solveDrawnLayout(parent, children, parentLayout);
  if (!resolution || resolution.stats.lines.length !== 1) return null;
  const items = [...resolution.items].map(([id, transform]) => ({
    id,
    ...resolveTransformedFlowReservation(transform),
  }));
  return (carried, worldDelta, parentAffine) => {
    let delta: Point;
    try {
      delta = mapAffineVector(invertAffine(parentAffine), worldDelta);
    } catch {
      return null;
    }
    return resolveAutoLayoutReorderSlot(
      items,
      carried,
      layout.direction,
      layout.direction === 'horizontal' ? delta.x : delta.y,
    );
  };
}

/**
 * Re-project a decided insertion onto a layout that already holds the carried
 * items at `flowSlot`: the seam directly before them, on their line.
 */
export function carriedAutoLayoutInsertion(
  input: AutoLayoutCanvasInput,
  parentId: string,
  flowSlot: number,
  structuralIndex: number,
): AutoLayoutInsertionPreview | null {
  const layout = input.node.components.children?.flexLayout;
  if (!layout) return null;
  const lines = classifyAutoLayoutLines(
    input.items,
    layout.direction,
    layout.wrap,
    input.lineItemCounts,
  );
  const segment = insertionSegment(
    input,
    autoLayoutSlotBefore(lines, flowSlot),
  );
  return segment ? { parentId, flowSlot, structuralIndex, segment } : null;
}
