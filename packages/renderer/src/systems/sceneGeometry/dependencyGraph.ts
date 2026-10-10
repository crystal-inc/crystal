import { hasComponent } from '@repo/engine/nodes';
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
export interface GeometryDependencyIndex extends GeometryNodeOrder {
  readonly outgoing: ReadonlyMap<string, readonly GeometryDependencyEdge[]>;
}

export interface GeometryNodeOrder {
  readonly depthByNodeId: ReadonlyMap<string, number>;
  readonly documentOrderByNodeId: ReadonlyMap<string, number>;
}

export interface GeometryTaskOrder extends GeometryNodeOrder {
  readonly tasks: readonly GeometryQuantityRef[];
}

export interface GeometryDependencyGraph
  extends GeometryDependencyIndex, GeometryTaskOrder {
  readonly edges: readonly GeometryDependencyEdge[];
}

const quantityOrdinal = new Map<GeometryQuantity, number>(
  GEOMETRY_QUANTITIES.map((quantity, index) => [quantity, index]),
);

function isBottomUpQuantity(ordinal: number): boolean {
  return ordinal <= 2 || ordinal >= 7;
}

export function isBottomUpGeometryQuantity(
  quantity: GeometryQuantity,
): boolean {
  const ordinal = quantityOrdinal.get(quantity);
  return ordinal !== undefined && isBottomUpQuantity(ordinal);
}

const quantitiesInTaskGroupOrder = [
  ...GEOMETRY_QUANTITIES.filter((_, ordinal) => isBottomUpQuantity(ordinal)),
  ...GEOMETRY_QUANTITIES.filter((_, ordinal) => !isBottomUpQuantity(ordinal)),
];

function taskKey(task: GeometryQuantityRef): string {
  return `${task.nodeId}\u0000${task.quantity}`;
}

function indexOutgoingEdges(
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
  const leftBottomUp = isBottomUpQuantity(leftOrdinal);
  const rightBottomUp = isBottomUpQuantity(rightOrdinal);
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

export function buildGeometryNodeOrder(
  read: GeometryReadView,
  rootIds: readonly string[] = read.getRootIds(),
): GeometryNodeOrder {
  const { depthByNodeId, documentOrderByNodeId } = collectNodeOrder(
    read,
    rootIds,
  );
  return { depthByNodeId, documentOrderByNodeId };
}

export function orderedGeometryTasks(
  order: GeometryNodeOrder,
  compareCodeUnits: (left: string, right: string) => number,
): readonly GeometryQuantityRef[] {
  return [...order.documentOrderByNodeId.keys()]
    .flatMap((nodeId) =>
      GEOMETRY_QUANTITIES.map((quantity) => ({ nodeId, quantity })),
    )
    .sort((left, right) => compareTasks(left, right, order, compareCodeUnits));
}

/** Whole-scope projection needs every task, without first traversing edges. */
export function buildGeometryTaskOrder(
  read: GeometryReadView,
  compareCodeUnits: (left: string, right: string) => number,
  rootIds: readonly string[] = read.getRootIds(),
): GeometryTaskOrder {
  const order = buildGeometryNodeOrder(read, rootIds);
  return { tasks: orderedGeometryTasks(order, compareCodeUnits), ...order };
}

export function buildGeometryDependencyGraph(
  read: GeometryReadView,
  compareCodeUnits: (left: string, right: string) => number,
  rootIds: readonly string[] = read.getRootIds(),
): GeometryDependencyGraph {
  const order = buildGeometryTaskOrder(read, compareCodeUnits, rootIds);
  const graph = buildGeometryDependencies(read, order);
  const edges = [...graph.edges].sort(
    (left, right) =>
      compareTasks(left.from, right.from, order, compareCodeUnits) ||
      compareTasks(left.to, right.to, order, compareCodeUnits) ||
      compareCodeUnits(left.reason, right.reason),
  );
  const outgoing = indexOutgoingEdges(edges);
  return { ...order, edges, outgoing };
}

/** Expand the order from this same read when reachable-edge planning is needed. */
export function buildGeometryDependencies(
  read: GeometryReadView,
  order: GeometryNodeOrder,
): Omit<GeometryDependencyGraph, 'tasks'> {
  const { depthByNodeId, documentOrderByNodeId } = order;
  const nodeIds = [...documentOrderByNodeId.keys()];
  const edges: GeometryDependencyEdge[] = [];
  const edgeKeys = new Set<string>();
  const addEdge = (
    from: GeometryQuantityRef,
    to: GeometryQuantityRef,
    reason: GeometryDependencyEdge['reason'],
    backEdge = false,
  ): void => {
    const key = `${taskKey(from)}\u0000${taskKey(to)}\u0000${reason}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push({
      from: { ...from },
      to: { ...to },
      reason,
      backEdge,
    });
  };

  for (const parentId of nodeIds) {
    const parent = read.getNode(parentId);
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
        addEdge(
          { nodeId: childId, quantity: 'baseline' },
          { nodeId: parentId, quantity: 'allocated-block' },
          'baseline-measurement',
          true,
        );
      }
    }
  }

  // Reachability needs adjacency, not a globally sorted full task/edge vector.
  // Worklists and cycle diagnostics apply their own canonical ordering.
  const outgoing = indexOutgoingEdges(edges);
  return { edges, outgoing, depthByNodeId, documentOrderByNodeId };
}

/** An initial bottom-up fact on every node proves membership and collapsed task order. */
export function coversGeometryScope(
  order: Pick<GeometryTaskOrder, 'depthByNodeId'>,
  invalidations: readonly GeometryInvalidationFact[],
): boolean {
  const nodes = new Set<string>();
  for (const fact of invalidations) {
    if (
      order.depthByNodeId.has(fact.nodeId) &&
      isBottomUpGeometryQuantity(fact.quantity)
    ) {
      nodes.add(fact.nodeId);
    }
  }
  return nodes.size === order.depthByNodeId.size;
}

export function hasGeometryDependencies(
  order: GeometryDependencyIndex | GeometryNodeOrder,
): order is GeometryDependencyIndex {
  return 'outgoing' in order;
}

function collectGeometryReachability(
  graph: GeometryDependencyIndex,
  invalidations: readonly GeometryInvalidationFact[],
) {
  // Each node has exactly ten quantities. Keep reachability in ten bits
  // rather than allocating a node/quantity string for every visited edge.
  const queuedByNode = new Map<string, number>();
  const pending: GeometryQuantityRef[] = [];
  const enqueue = (task: GeometryQuantityRef): void => {
    const ordinal = quantityOrdinal.get(task.quantity);
    if (ordinal === undefined) return;
    const bit = 1 << ordinal;
    const previous = queuedByNode.get(task.nodeId) ?? 0;
    if ((previous & bit) !== 0) return;
    queuedByNode.set(task.nodeId, previous | bit);
    pending.push(task);
  };
  for (const fact of invalidations) {
    if (graph.depthByNodeId.has(fact.nodeId)) {
      enqueue({ nodeId: fact.nodeId, quantity: fact.quantity });
    }
  }
  for (let index = 0; index < pending.length; index += 1) {
    const current = pending[index]!;
    for (const edge of graph.outgoing.get(taskKey(current)) ?? []) {
      enqueue(edge.to);
    }
  }
  return { pending, queuedByNode };
}

function orderedNodeFrontier(
  order: GeometryNodeOrder,
  firstTasks: GeometryQuantityRef[],
  compareCodeUnits: (left: string, right: string) => number,
): ReadonlySet<string> {
  firstTasks.sort((left, right) =>
    compareTasks(left, right, order, compareCodeUnits),
  );
  return new Set(firstTasks.map(({ nodeId }) => nodeId));
}

/** Every full-scope node has a bottom-up task; quantity ordering within it is unused. */
export function orderedGeometryNodes(
  order: GeometryNodeOrder,
  compareCodeUnits: (left: string, right: string) => number,
): ReadonlySet<string> {
  return orderedNodeFrontier(
    order,
    [...order.depthByNodeId.keys()].map((nodeId) => ({
      nodeId,
      quantity: GEOMETRY_QUANTITIES[0],
    })),
    compareCodeUnits,
  );
}

/** Canonical stages need the reachable nodes, without unused quantity sorting. */
export function planGeometryAffectedIds(
  graph: GeometryDependencyIndex,
  invalidations: readonly GeometryInvalidationFact[],
  compareCodeUnits: (left: string, right: string) => number,
): ReadonlySet<string> {
  const { queuedByNode } = collectGeometryReachability(graph, invalidations);
  // Preserve the collapsed task order, including ties in a stage's locale
  // comparator, but sort only one earliest task per reached node.
  const firstTasks = [...queuedByNode].map(([nodeId, mask]) => ({
    nodeId,
    quantity: quantitiesInTaskGroupOrder.find(
      (quantity) => (mask & (1 << quantityOrdinal.get(quantity)!)) !== 0,
    )!,
  }));
  return orderedNodeFrontier(graph, firstTasks, compareCodeUnits);
}

export function planGeometryWorklist(
  graph: GeometryDependencyIndex,
  invalidations: readonly GeometryInvalidationFact[],
  compareCodeUnits: (left: string, right: string) => number,
): readonly GeometryQuantityRef[] {
  return collectGeometryReachability(graph, invalidations).pending.sort(
    (left, right) => compareTasks(left, right, graph, compareCodeUnits),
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
