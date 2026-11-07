import {
  hasComponent,
  isAutoFittingContainer,
  type BaseNode,
  type NodeComponents,
} from '@repo/engine/nodes';
import type { GeometryReadView } from './types';

export const GEOMETRY_QUANTITIES = [
  'intrinsic-inline',
  'intrinsic-block',
  'baseline',
  'allocated-inline',
  'allocated-block',
  'position-inline',
  'position-block',
  'reservation-inline',
  'reservation-block',
  'final-transform',
] as const;

export type GeometryQuantity = (typeof GEOMETRY_QUANTITIES)[number];

export type GeometryInvalidationReason =
  | 'node-change'
  | 'text-content'
  | 'font-resource'
  | 'container-size'
  | 'layout-config'
  | 'participation'
  | 'reparent'
  | 'stroke'
  | 'delete'
  | 'child-size';

export interface GeometryQuantityRef {
  readonly nodeId: string;
  readonly quantity: GeometryQuantity;
}

export interface GeometryInvalidationFact extends GeometryQuantityRef {
  readonly reason: GeometryInvalidationReason;
}

export interface GeometryDependencyEdge {
  readonly from: GeometryQuantityRef;
  readonly to: GeometryQuantityRef;
  readonly reason:
    | 'container-allocation'
    | 'flow-placement'
    | 'item-finalization'
    | 'reservation-finalization'
    | 'hug-intrinsic'
    | 'hug-finalization'
    | 'text-inline-measurement'
    | 'baseline-measurement'
    | 'absolute-constraints';
  readonly backEdge: boolean;
}

/** The reusable part of a dependency graph; incremental planning needs no full task vector. */
export interface GeometryDependencyIndex {
  readonly outgoing: ReadonlyMap<string, readonly GeometryDependencyEdge[]>;
  readonly depthByNodeId: ReadonlyMap<string, number>;
  readonly documentOrderByNodeId: ReadonlyMap<string, number>;
  /**
   * Each indexed node's {@link geometryEdgeSignature} when the index was
   * built: what its own edges were derived from. Absent on an index that
   * predates it, which then fails closed on every non-neutral edit.
   */
  readonly edgeSignatureByNodeId?: ReadonlyMap<string, string>;
}

export interface GeometryDependencyGraph extends GeometryDependencyIndex {
  readonly tasks: readonly GeometryQuantityRef[];
  readonly edges: readonly GeometryDependencyEdge[];
}

const quantityOrdinal = new Map<GeometryQuantity, number>(
  GEOMETRY_QUANTITIES.map((quantity, index) => [quantity, index]),
);

function taskKey(task: GeometryQuantityRef): string {
  return `${task.nodeId}\u0000${task.quantity}`;
}

function compareTasks(
  left: GeometryQuantityRef,
  right: GeometryQuantityRef,
  graph: Pick<
    GeometryDependencyGraph,
    'depthByNodeId' | 'documentOrderByNodeId'
  >,
  compareCodeUnits: (left: string, right: string) => number,
): number {
  const leftOrdinal = quantityOrdinal.get(left.quantity) ?? 0;
  const rightOrdinal = quantityOrdinal.get(right.quantity) ?? 0;
  const leftBottomUp = isBottomUpOrdinal(leftOrdinal);
  const rightBottomUp = isBottomUpOrdinal(rightOrdinal);
  if (leftBottomUp !== rightBottomUp) return leftBottomUp ? -1 : 1;
  const leftDepth = graph.depthByNodeId.get(left.nodeId) ?? 0;
  const rightDepth = graph.depthByNodeId.get(right.nodeId) ?? 0;
  const byDepth = leftBottomUp
    ? rightDepth - leftDepth
    : leftDepth - rightDepth;
  return (
    byDepth ||
    (graph.documentOrderByNodeId.get(left.nodeId) ?? 0) -
      (graph.documentOrderByNodeId.get(right.nodeId) ?? 0) ||
    compareCodeUnits(left.nodeId, right.nodeId) ||
    leftOrdinal - rightOrdinal
  );
}

/**
 * Whether a container sizes or places itself from its children: Flex flow,
 * and an auto-fitting group or component set. A fixed-size frame only hands
 * its size down (constraints), so a child's edit, arrival or departure never
 * reaches it.
 */
export function containerReadsChildren(node: BaseNode): boolean {
  return (
    node.components.children?.flexLayout != null ||
    isAutoFittingContainer(node)
  );
}

/** What a container that reads its children re-solves when one leaves. */
export function departureInvalidations(
  parentId: string,
  reason: 'delete' | 'reparent' | 'participation' = 'delete',
): readonly GeometryInvalidationFact[] {
  return (
    [
      'intrinsic-inline',
      'intrinsic-block',
      'allocated-inline',
      'allocated-block',
      'final-transform',
    ] as const
  ).map((quantity) => ({ nodeId: parentId, quantity, reason }));
}

function collectNodeOrder(
  read: GeometryReadView,
  rootIds: readonly string[],
): {
  readonly nodeIds: readonly string[];
  readonly depthByNodeId: ReadonlyMap<string, number>;
  readonly documentOrderByNodeId: ReadonlyMap<string, number>;
} {
  const nodeIds: string[] = [];
  const depthByNodeId = new Map<string, number>();
  const documentOrderByNodeId = new Map<string, number>();
  const seen = new Set<string>();
  const pending = [...rootIds].reverse().map((id) => ({ id, depth: 0 }));
  while (pending.length > 0) {
    const { id, depth } = pending.pop()!;
    if (seen.has(id) || !read.getNode(id)) continue;
    seen.add(id);
    depthByNodeId.set(id, depth);
    documentOrderByNodeId.set(id, nodeIds.length);
    nodeIds.push(id);
    const childIds = read.getChildIds(id);
    for (let index = childIds.length - 1; index >= 0; index -= 1) {
      pending.push({ id: childIds[index]!, depth: depth + 1 });
    }
  }
  return { nodeIds, depthByNodeId, documentOrderByNodeId };
}

function axisSizing(
  read: GeometryReadView,
  parentId: string,
  axis: 'inline' | 'block',
): 'fixed' | 'hug' {
  const parent = read.getNode(parentId);
  const flex = parent?.components.children?.flexLayout;
  if (flex) {
    const physical =
      flex.direction === 'horizontal'
        ? axis === 'inline'
          ? 'horizontal'
          : 'vertical'
        : axis === 'inline'
          ? 'vertical'
          : 'horizontal';
    return flex.sizing[physical];
  }
  return 'fixed';
}

/**
 * Components no dependency edge is built from. Edges follow topology, the
 * container's `children` (Flex direction and sizing), a child's `layoutChild`
 * participation and whether a flow child carries `text`; instances and value
 * sources can change what those resolve to, so they are not listed.
 */
const EDGE_NEUTRAL_COMPONENTS: ReadonlySet<keyof NodeComponents> = new Set<
  keyof NodeComponents
>([
  'transform',
  'appearance',
  'fills',
  'strokes',
  'effects',
  'cornerRadius',
  'cornerSmoothing',
  'constraints',
  'points',
  'endpoints',
  'path',
  'image',
]);

/**
 * Components whose edit can change edges only through what
 * {@link geometryEdgeSignature} reads. A `gap`, a padding, an alignment, a
 * min/max bound or a text run leaves the node's signature — and so every edge
 * it takes part in — exactly as it was.
 */
const SIGNATURE_GOVERNED_COMPONENTS: ReadonlySet<keyof NodeComponents> =
  new Set<keyof NodeComponents>(['children', 'layoutChild', 'text']);

/**
 * Everything about ONE node that {@link collectGeometryDependencies} derives
 * that node's edges from, given unchanged topology: whether it holds children,
 * whether it reads them (Flex or auto-fit), its Flex direction and sizing, its
 * participation in its parent's flow and whether it carries text. Two nodes
 * with the same signature under the same parent and children get the same
 * edges.
 */
export function geometryEdgeSignature(node: BaseNode): string {
  const children = node.components.children;
  const flex = children?.flexLayout;
  return [
    children ? 'c' : '-',
    containerReadsChildren(node) ? 'r' : '-',
    flex
      ? `${flex.direction}:${flex.sizing.horizontal}:${flex.sizing.vertical}`
      : '-',
    node.components.layoutChild?.participation === 'absolute' ? 'a' : '-',
    hasComponent(node, 'text') ? 't' : '-',
  ].join('|');
}

/**
 * Whether `touched` components of `node` leave every edge of `index` exact,
 * given unchanged topology. A text edit keeps its node's edges while the node
 * still has text exactly when the index gave it text edges.
 */
export function touchesPreserveGeometryDependencies(
  index: GeometryDependencyIndex,
  node: BaseNode | undefined,
  touched: ReadonlySet<keyof NodeComponents> | undefined,
): boolean {
  if (!node || !touched || touched.size === 0) return false;
  const signature = index.edgeSignatureByNodeId?.get(node.id);
  if (
    signature !== undefined &&
    [...touched].every(
      (key) =>
        EDGE_NEUTRAL_COMPONENTS.has(key) ||
        SIGNATURE_GOVERNED_COMPONENTS.has(key),
    )
  )
    return geometryEdgeSignature(node) === signature;
  for (const key of touched) {
    if (EDGE_NEUTRAL_COMPONENTS.has(key)) continue;
    if (key !== 'text') return false;
    const fromInline = index.outgoing.get(
      taskKey({ nodeId: node.id, quantity: 'allocated-inline' }),
    );
    const hadTextEdges =
      fromInline?.some((edge) => edge.reason === 'text-inline-measurement') ??
      false;
    const flowChild =
      index.outgoing
        .get(taskKey({ nodeId: node.id, quantity: 'intrinsic-inline' }))
        ?.some((edge) => edge.reason === 'reservation-finalization') ?? false;
    if (hadTextEdges !== (flowChild && hasComponent(node, 'text')))
      return false;
  }
  return true;
}

/** Every node in document order plus the edges between their quantities. */
function collectGeometryDependencies(
  read: GeometryReadView,
  rootIds: readonly string[],
) {
  const { nodeIds, depthByNodeId, documentOrderByNodeId } = collectNodeOrder(
    read,
    rootIds,
  );
  const edges: GeometryDependencyEdge[] = [];
  const signatures = new Map<string, string>();
  // Each node is visited once and each child has one parent, so every edge is
  // added exactly once; the arguments are fresh literals owned by the edge.
  const addEdge = (
    from: GeometryQuantityRef,
    to: GeometryQuantityRef,
    reason: GeometryDependencyEdge['reason'],
    backEdge = false,
  ): void => {
    edges.push({ from, to, reason, backEdge });
  };

  for (const parentId of nodeIds) {
    const parent = read.getNode(parentId);
    if (parent) signatures.set(parentId, geometryEdgeSignature(parent));
    if (!parent?.components.children) continue;
    for (const axis of ['inline', 'block'] as const) {
      addEdge(
        { nodeId: parentId, quantity: 'final-transform' },
        { nodeId: parentId, quantity: `allocated-${axis}` },
        'container-allocation',
      );
      if (axisSizing(read, parentId, axis) === 'hug') {
        addEdge(
          { nodeId: parentId, quantity: `intrinsic-${axis}` },
          { nodeId: parentId, quantity: 'final-transform' },
          'hug-finalization',
          true,
        );
      }
    }
    const readsChildren = containerReadsChildren(parent);
    const flow = parent.components.children.flexLayout != null;
    for (const childId of read.getChildIds(parentId)) {
      const child = read.getNode(childId);
      if (!child) continue;
      const absolute =
        child.components.layoutChild?.participation === 'absolute';
      if (absolute) {
        addEdge(
          { nodeId: parentId, quantity: 'final-transform' },
          { nodeId: childId, quantity: 'final-transform' },
          'absolute-constraints',
        );
        continue;
      }
      for (const axis of ['inline', 'block'] as const) {
        addEdge(
          { nodeId: childId, quantity: `intrinsic-${axis}` },
          { nodeId: childId, quantity: `reservation-${axis}` },
          'reservation-finalization',
        );
        addEdge(
          { nodeId: parentId, quantity: `allocated-${axis}` },
          { nodeId: childId, quantity: `allocated-${axis}` },
          'container-allocation',
        );
        addEdge(
          { nodeId: parentId, quantity: `allocated-${axis}` },
          { nodeId: childId, quantity: `position-${axis}` },
          'flow-placement',
        );
        addEdge(
          { nodeId: childId, quantity: `allocated-${axis}` },
          { nodeId: childId, quantity: 'final-transform' },
          'item-finalization',
        );
        addEdge(
          { nodeId: childId, quantity: `position-${axis}` },
          { nodeId: childId, quantity: 'final-transform' },
          'item-finalization',
        );
        addEdge(
          { nodeId: childId, quantity: 'final-transform' },
          { nodeId: childId, quantity: `reservation-${axis}` },
          'reservation-finalization',
        );
        if (readsChildren)
          addEdge(
            { nodeId: childId, quantity: `reservation-${axis}` },
            { nodeId: parentId, quantity: `allocated-${axis}` },
            'container-allocation',
            true,
          );
        if (axisSizing(read, parentId, axis) === 'hug') {
          addEdge(
            { nodeId: childId, quantity: `intrinsic-${axis}` },
            { nodeId: parentId, quantity: `intrinsic-${axis}` },
            'hug-intrinsic',
            true,
          );
          addEdge(
            { nodeId: childId, quantity: `reservation-${axis}` },
            { nodeId: parentId, quantity: `intrinsic-${axis}` },
            'hug-intrinsic',
            true,
          );
        }
      }
      if (hasComponent(child, 'text')) {
        addEdge(
          { nodeId: childId, quantity: 'allocated-inline' },
          { nodeId: childId, quantity: 'intrinsic-block' },
          'text-inline-measurement',
          true,
        );
        addEdge(
          { nodeId: childId, quantity: 'allocated-inline' },
          { nodeId: childId, quantity: 'baseline' },
          'baseline-measurement',
          true,
        );
        // Baseline alignment belongs to Flex flow.
        if (flow)
          addEdge(
            { nodeId: childId, quantity: 'baseline' },
            { nodeId: parentId, quantity: 'allocated-block' },
            'baseline-measurement',
            true,
          );
      }
    }
  }

  return { nodeIds, depthByNodeId, documentOrderByNodeId, edges, signatures };
}

function outgoingEdges(
  edges: readonly GeometryDependencyEdge[],
): Map<string, GeometryDependencyEdge[]> {
  const outgoing = new Map<string, GeometryDependencyEdge[]>();
  for (const edge of edges) {
    const key = taskKey(edge.from);
    const list = outgoing.get(key);
    if (list) list.push(edge);
    else outgoing.set(key, [edge]);
  }
  return outgoing;
}

/**
 * The same dependencies as {@link buildGeometryDependencyGraph}, without the
 * ordered task and edge vectors only a whole-scene projection walks. Every
 * reader of the index is insensitive to the order of an outgoing list, so the
 * two page-sized sorts are skipped: an incremental frame that changed topology
 * (a drag lifting one layer out of its parent) rebuilds only what it plans with.
 */
export function buildGeometryDependencyIndex(
  read: GeometryReadView,
  rootIds: readonly string[] = read.getRootIds(),
): GeometryDependencyIndex {
  const { depthByNodeId, documentOrderByNodeId, edges, signatures } =
    collectGeometryDependencies(read, rootIds);
  return {
    outgoing: outgoingEdges(edges),
    depthByNodeId,
    documentOrderByNodeId,
    edgeSignatureByNodeId: signatures,
  };
}

/** Document order is a page root's ordinal times this, plus the node's place in it. */
const ROOT_ORDER_STRIDE = 2 ** 24;

/**
 * The dependency index kept per page root. Every edge joins a parent and its
 * child, so none leaves a page root's subtree, and a structural change (a drag
 * dropping into another frame, an undo, a delete) rebuilds only the subtrees it
 * touched rather than the page. Owner: the geometry system, which drops it with
 * its graph binding.
 *
 * Document order is `rootOrdinal * ROOT_ORDER_STRIDE + place`: a rebuilt
 * subtree keeps its root's ordinal, and a new root takes the next one. It is
 * a deterministic tie-break between tasks; tasks of different roots share no
 * edge, so their relative order never changes a result.
 */
export class GeometryDependencyForest {
  private readonly outgoing = new Map<string, GeometryDependencyEdge[]>();
  private readonly depthByNodeId = new Map<string, number>();
  private readonly documentOrderByNodeId = new Map<string, number>();
  private readonly rootByNodeId = new Map<string, string>();
  private readonly edgeSignatureByNodeId = new Map<string, string>();
  private readonly membersByRoot = new Map<string, readonly string[]>();
  private readonly ordinalByRoot = new Map<string, number>();
  private nextOrdinal = 0;
  readonly index: GeometryDependencyIndex = {
    outgoing: this.outgoing,
    depthByNodeId: this.depthByNodeId,
    documentOrderByNodeId: this.documentOrderByNodeId,
    edgeSignatureByNodeId: this.edgeSignatureByNodeId,
  };

  static build(read: GeometryReadView): GeometryDependencyForest {
    const forest = new GeometryDependencyForest();
    forest.replaceRoots(read, read.getRootIds());
    return forest;
  }

  /** The page root whose subtree held `nodeId` when it was last indexed. */
  rootOf(nodeId: string): string | undefined {
    return this.rootByNodeId.get(nodeId);
  }

  /**
   * Re-index these page roots from `read`. Pass every root a change left or
   * entered: a node that moved between roots is removed from its old one and
   * added to its new one. A root that is no longer a page root is dropped.
   */
  replaceRoots(read: GeometryReadView, rootIds: Iterable<string>): void {
    const roots = [...new Set(rootIds)];
    // Remove every touched subtree first, so a node moving between two of
    // them is not deleted again after its new subtree added it.
    for (const rootId of roots) {
      for (const nodeId of this.membersByRoot.get(rootId) ?? []) {
        for (const quantity of GEOMETRY_QUANTITIES)
          this.outgoing.delete(taskKey({ nodeId, quantity }));
        this.depthByNodeId.delete(nodeId);
        this.documentOrderByNodeId.delete(nodeId);
        this.rootByNodeId.delete(nodeId);
        this.edgeSignatureByNodeId.delete(nodeId);
      }
      this.membersByRoot.delete(rootId);
    }
    for (const rootId of roots) {
      if (!read.getNode(rootId) || read.getParentId(rootId) != null) {
        this.ordinalByRoot.delete(rootId);
        continue;
      }
      let ordinal = this.ordinalByRoot.get(rootId);
      if (ordinal === undefined) {
        ordinal = this.nextOrdinal++;
        this.ordinalByRoot.set(rootId, ordinal);
      }
      const { nodeIds, depthByNodeId, documentOrderByNodeId, edges, signatures } =
        collectGeometryDependencies(read, [rootId]);
      for (const [nodeId, signature] of signatures)
        this.edgeSignatureByNodeId.set(nodeId, signature);
      for (const nodeId of nodeIds) {
        this.depthByNodeId.set(nodeId, depthByNodeId.get(nodeId)!);
        this.documentOrderByNodeId.set(
          nodeId,
          ordinal * ROOT_ORDER_STRIDE + documentOrderByNodeId.get(nodeId)!,
        );
        this.rootByNodeId.set(nodeId, rootId);
      }
      for (const [key, list] of outgoingEdges(edges)) this.outgoing.set(key, list);
      this.membersByRoot.set(rootId, nodeIds);
    }
  }
}

/** The page root above `nodeId` in `read`, or `undefined` when it is gone. */
export function geometryRootOf(
  read: GeometryReadView,
  nodeId: string,
): string | undefined {
  if (!read.getNode(nodeId)) return undefined;
  const seen = new Set<string>();
  let current = nodeId;
  for (;;) {
    const parentId = read.getParentId(current);
    if (parentId == null || seen.has(parentId) || !read.getNode(parentId))
      return current;
    seen.add(current);
    current = parentId;
  }
}

/** Quantities {@link compareTasks} settles bottom-up, then top-down, each in ordinal order. */
const BOTTOM_UP_QUANTITIES = GEOMETRY_QUANTITIES.filter((_, ordinal) =>
  isBottomUpOrdinal(ordinal),
);
const TOP_DOWN_QUANTITIES = GEOMETRY_QUANTITIES.filter(
  (_, ordinal) => !isBottomUpOrdinal(ordinal),
);

function isBottomUpOrdinal(ordinal: number): boolean {
  return ordinal <= 2 || ordinal >= 7;
}

/**
 * Every task of `nodeIds` in exactly the order {@link compareTasks} sorts
 * them, emitted rather than sorted. `nodeIds` is in document order and each
 * node has a distinct document position, so the comparator's id tie-break is
 * never reached: bottom-up quantities come first, deepest node first, then
 * document order, then ordinal; top-down quantities follow, shallowest first.
 * Bucketing by depth is linear, where sorting the page's ten tasks per node
 * through Map lookups in a comparator was the dominant cost of a whole-page
 * projection's graph (one million tasks on a 100k-node page).
 *
 * `rank` is each task's position, keyed by node, for ordering edges by it.
 */
function orderedTasks(
  nodeIds: readonly string[],
  depthByNodeId: ReadonlyMap<string, number>,
): {
  readonly tasks: GeometryQuantityRef[];
  readonly bottomUpRank: ReadonlyMap<string, number>;
  readonly topDownRank: ReadonlyMap<string, number>;
} {
  const byDepth: string[][] = [];
  for (const nodeId of nodeIds) {
    const depth = depthByNodeId.get(nodeId) ?? 0;
    (byDepth[depth] ??= []).push(nodeId);
  }
  const tasks: GeometryQuantityRef[] = [];
  const bottomUpRank = new Map<string, number>();
  const topDownRank = new Map<string, number>();
  for (let depth = byDepth.length - 1; depth >= 0; depth -= 1) {
    for (const nodeId of byDepth[depth] ?? []) {
      bottomUpRank.set(nodeId, tasks.length);
      for (const quantity of BOTTOM_UP_QUANTITIES)
        tasks.push({ nodeId, quantity });
    }
  }
  for (const nodes of byDepth) {
    for (const nodeId of nodes ?? []) {
      topDownRank.set(nodeId, tasks.length);
      for (const quantity of TOP_DOWN_QUANTITIES)
        tasks.push({ nodeId, quantity });
    }
  }
  return { tasks, bottomUpRank, topDownRank };
}

const bottomUpOffset = new Map<GeometryQuantity, number>(
  BOTTOM_UP_QUANTITIES.map((quantity, offset) => [quantity, offset]),
);
const topDownOffset = new Map<GeometryQuantity, number>(
  TOP_DOWN_QUANTITIES.map((quantity, offset) => [quantity, offset]),
);

export function buildGeometryDependencyGraph(
  read: GeometryReadView,
  compareCodeUnits: (left: string, right: string) => number,
  rootIds: readonly string[] = read.getRootIds(),
): GeometryDependencyGraph {
  const { nodeIds, depthByNodeId, documentOrderByNodeId, edges, signatures } =
    collectGeometryDependencies(read, rootIds);
  const { tasks, bottomUpRank, topDownRank } = orderedTasks(
    nodeIds,
    depthByNodeId,
  );
  // An edge's task order is its endpoints' positions in `tasks`: the same
  // order `compareTasks` gives, read once per endpoint instead of once per
  // comparison. Every endpoint is an indexed node (edges join a visited parent
  // and its existing children).
  const rankOf = (ref: GeometryQuantityRef): number => {
    const offset = bottomUpOffset.get(ref.quantity);
    return offset !== undefined
      ? bottomUpRank.get(ref.nodeId)! + offset
      : topDownRank.get(ref.nodeId)! + topDownOffset.get(ref.quantity)!;
  };
  const fromRank = new Float64Array(edges.length);
  const toRank = new Float64Array(edges.length);
  const order: number[] = [];
  for (let index = 0; index < edges.length; index += 1) {
    fromRank[index] = rankOf(edges[index]!.from);
    toRank[index] = rankOf(edges[index]!.to);
    order.push(index);
  }
  order.sort(
    (left, right) =>
      fromRank[left]! - fromRank[right]! ||
      toRank[left]! - toRank[right]! ||
      compareCodeUnits(edges[left]!.reason, edges[right]!.reason) ||
      left - right,
  );
  const sortedEdges = order.map((index) => edges[index]!);
  return {
    tasks,
    edges: sortedEdges,
    outgoing: outgoingEdges(sortedEdges),
    depthByNodeId,
    documentOrderByNodeId,
    edgeSignatureByNodeId: signatures,
  };
}

/**
 * The container whose flow a node took part in when `index` was built: the
 * parent its reservation is allocated into. `null` when no parent quantity
 * depended on it (a page root, an absolute child, a child of a container that
 * does not read its children); `undefined` when the index
 * never held the node. Retained across a topology change to place departed
 * children after deletion, reparenting, or becoming absolute.
 */
export function indexedFlowParent(
  index: GeometryDependencyIndex,
  nodeId: string,
): string | null | undefined {
  if (!index.depthByNodeId.has(nodeId)) return undefined;
  for (const edge of index.outgoing.get(
    taskKey({ nodeId, quantity: 'reservation-inline' }),
  ) ?? [])
    if (
      edge.reason === 'container-allocation' &&
      edge.to.quantity === 'allocated-inline'
    )
      return edge.to.nodeId;
  return null;
}

export function planGeometryWorklist(
  graph: GeometryDependencyIndex,
  invalidations: readonly GeometryInvalidationFact[],
  compareCodeUnits: (left: string, right: string) => number,
  /**
   * Whether the closure follows this edge. Omitted, every edge is followed —
   * the complete static closure. The projection passes a gate that defers a
   * container's descent into its children until the container is known to
   * change their inputs (see {@link SceneGeometryProjection}).
   */
  follows?: (edge: GeometryDependencyEdge) => boolean,
): readonly GeometryQuantityRef[] {
  if (invalidations.length === 0) return [];
  const queued = new Map<string, GeometryQuantityRef>();
  for (const fact of invalidations) {
    // Every node in the graph has every quantity. A full task lookup map
    // duplicates all of them on each drag commit, even when only one fact is
    // invalidated; membership in the graph's node index is sufficient.
    if (
      !graph.depthByNodeId.has(fact.nodeId) ||
      !quantityOrdinal.has(fact.quantity)
    )
      continue;
    const key = taskKey(fact);
    queued.set(key, { nodeId: fact.nodeId, quantity: fact.quantity });
  }
  const pending = [...queued.values()];
  for (let index = 0; index < pending.length; index += 1) {
    const current = pending[index]!;
    for (const edge of graph.outgoing.get(taskKey(current)) ?? []) {
      const key = taskKey(edge.to);
      if (queued.has(key)) continue;
      if (follows !== undefined && !follows(edge)) continue;
      queued.set(key, edge.to);
      pending.push(edge.to);
    }
  }
  return [...queued.values()].sort((left, right) =>
    compareTasks(left, right, graph, compareCodeUnits),
  );
}

export function stableCyclePath(
  graph: GeometryDependencyIndex,
  worklist: readonly GeometryQuantityRef[],
  compareCodeUnits: (left: string, right: string) => number,
): readonly GeometryQuantityRef[] {
  const active = new Set(worklist.map(taskKey));
  const visited = new Set<string>();
  const onStack = new Map<string, number>();
  const path: GeometryQuantityRef[] = [];
  const ordered = [...worklist].sort((left, right) =>
    compareTasks(left, right, graph, compareCodeUnits),
  );
  const outgoingFor = (task: GeometryQuantityRef) =>
    [...(graph.outgoing.get(taskKey(task)) ?? [])]
      .filter((edge) => active.has(taskKey(edge.to)))
      .sort((left, right) =>
        compareTasks(left.to, right.to, graph, compareCodeUnits),
      );
  const begin = (task: GeometryQuantityRef) => {
    const key = taskKey(task);
    visited.add(key);
    onStack.set(key, path.length);
    path.push(task);
    return { key, outgoing: outgoingFor(task), cursor: 0 };
  };
  for (const task of ordered) {
    if (visited.has(taskKey(task))) continue;
    const frames = [begin(task)];
    while (frames.length > 0) {
      const frame = frames[frames.length - 1]!;
      const edge = frame.outgoing[frame.cursor];
      if (!edge) {
        frames.pop();
        onStack.delete(frame.key);
        path.pop();
        continue;
      }
      frame.cursor += 1;
      const targetKey = taskKey(edge.to);
      const cycleStart = onStack.get(targetKey);
      if (cycleStart !== undefined) {
        return path.slice(cycleStart).map((entry) => ({ ...entry }));
      }
      if (!visited.has(targetKey)) {
        frames.push(begin(edge.to));
      }
    }
  }
  return [];
}
