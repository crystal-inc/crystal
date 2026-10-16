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

function dependencyKey(
  fromId: string,
  fromQuantity: GeometryQuantity,
  toId: string,
  toQuantity: GeometryQuantity,
  reason: GeometryDependencyEdge['reason'],
): string {
  return `${fromId}\u0000${fromQuantity}\u0000${toId}\u0000${toQuantity}\u0000${reason}`;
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
  const edges: GeometryDependencyEdge[] = [];
  const edgeKeys = new Set<string>();
  visitGeometryDependencies(
    read,
    { depthByNodeId, documentOrderByNodeId },
    (fromId, toId, pattern) => {
      const { fromQuantity, toQuantity, reason, backEdge } = pattern;
      const key = dependencyKey(fromId, fromQuantity, toId, toQuantity, reason);
      if (edgeKeys.has(key)) return;
      edgeKeys.add(key);
      edges.push({
        from: { nodeId: fromId, quantity: fromQuantity },
        to: { nodeId: toId, quantity: toQuantity },
        reason,
        backEdge,
      });
    },
  );
  return {
    edges,
    outgoing: indexOutgoingEdges(edges),
    depthByNodeId,
    documentOrderByNodeId,
  };
}

function visitGeometryDependencies(
  read: GeometryReadView,
  order: GeometryNodeOrder,
  visit: (fromId: string, toId: string, pattern: DependencyPattern) => void,
): void {
  const { documentOrderByNodeId } = order;
  const nodeIds = [...documentOrderByNodeId.keys()];

  for (const parentId of nodeIds) {
    const parent = read.getNode(parentId);
    if (!parent?.components.children) continue;
    for (const axis of ['inline', 'block'] as const) {
      visit(parentId, parentId, dependencyPatterns.containerAllocation[axis]);
      if (axisSizing(read, parentId, axis) === 'hug') {
        visit(parentId, parentId, dependencyPatterns.hugFinalization[axis]);
      }
    }
    for (const childId of read.getChildIds(parentId)) {
      const child = read.getNode(childId);
      if (!child) continue;
      const absolute =
        child.components.layoutChild?.participation === 'absolute';
      if (absolute) {
        visit(parentId, childId, dependencyPatterns.absoluteConstraints);
        continue;
      }
      for (const axis of ['inline', 'block'] as const) {
        visit(childId, childId, dependencyPatterns.intrinsicReservation[axis]);
        visit(parentId, childId, dependencyPatterns.childAllocation[axis]);
        visit(parentId, childId, dependencyPatterns.flowPlacement[axis]);
        visit(childId, childId, dependencyPatterns.allocatedFinalization[axis]);
        visit(
          childId,
          childId,
          dependencyPatterns.positionedFinalization[axis],
        );
        visit(childId, childId, dependencyPatterns.finalReservation[axis]);
        visit(
          childId,
          parentId,
          dependencyPatterns.reservationAllocation[axis],
        );
        if (axisSizing(read, parentId, axis) === 'hug') {
          visit(childId, parentId, dependencyPatterns.intrinsicHug[axis]);
          visit(childId, parentId, dependencyPatterns.reservationHug[axis]);
        }
      }
      if (hasComponent(child, 'text')) {
        visit(childId, childId, dependencyPatterns.textInlineMeasurement);
        visit(childId, childId, dependencyPatterns.textBaselineMeasurement);
        visit(childId, parentId, dependencyPatterns.parentBaselineMeasurement);
      }
    }
  }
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

function seedGeometryReachability(
  graph: GeometryNodeOrder,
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
  return { pending, queuedByNode, enqueue };
}

function finishGeometryReachability(
  graph: GeometryDependencyIndex,
  seeds: ReturnType<typeof seedGeometryReachability>,
) {
  const { pending, queuedByNode, enqueue } = seeds;
  for (let index = 0; index < pending.length; index += 1) {
    const current = pending[index]!;
    for (const edge of graph.outgoing.get(taskKey(current)) ?? []) {
      enqueue(edge.to);
    }
  }
  return { pending, queuedByNode };
}

function collectGeometryReachability(
  graph: GeometryDependencyIndex,
  invalidations: readonly GeometryInvalidationFact[],
) {
  return finishGeometryReachability(
    graph,
    seedGeometryReachability(graph, invalidations),
  );
}

const dependencyReasons: readonly GeometryDependencyEdge['reason'][] = [
  'container-allocation',
  'flow-placement',
  'item-finalization',
  'reservation-finalization',
  'hug-intrinsic',
  'hug-finalization',
  'text-inline-measurement',
  'baseline-measurement',
  'absolute-constraints',
];

const reasonOrdinal = new Map(
  dependencyReasons.map((reason, index) => [reason, index]),
);
const stringIncludes: (value: string, search: string) => boolean =
  Function.prototype.call.bind(String.prototype.includes);

// Capture the same finite vocabulary as the task comparator. The exported
// array is public; private integer addresses must not depend on later aliases.
const compactQuantities = [...quantityOrdinal.keys()];
const compactQuantityCount = compactQuantities.length;
const patternWordBits = 31;
const patternVocabularySize =
  compactQuantityCount * compactQuantityCount * dependencyReasons.length;
const patternBlockCount = Math.ceil(patternVocabularySize / patternWordBits);

interface DependencyPattern {
  readonly fromQuantity: GeometryQuantity;
  readonly toQuantity: GeometryQuantity;
  readonly reason: GeometryDependencyEdge['reason'];
  readonly backEdge: boolean;
  readonly fromOrdinal: number;
  readonly toOrdinal: number;
  readonly flags: number;
  readonly bit: number;
  readonly block: number;
}
// This module-owned vocabulary is finite and contains no document data.
// Equal quantity/reason tuples share a bit; backEdge is deliberately not part
// of edge identity, so the first emitted edge still wins.
const definedPatternOrdinals = new Map<number, number>();
function dependencyPattern(
  fromQuantity: GeometryQuantity,
  toQuantity: GeometryQuantity,
  reason: GeometryDependencyEdge['reason'],
  backEdge: boolean,
): DependencyPattern {
  const fromOrdinal = quantityOrdinal.get(fromQuantity)!;
  const toOrdinal = quantityOrdinal.get(toQuantity)!;
  const reasonIndex = reasonOrdinal.get(reason)!;
  const code =
    (fromOrdinal * compactQuantityCount + toOrdinal) *
      dependencyReasons.length +
    reasonIndex;
  let ordinal = definedPatternOrdinals.get(code);
  if (ordinal === undefined) {
    ordinal = definedPatternOrdinals.size;
    definedPatternOrdinals.set(code, ordinal);
  }
  return Object.freeze({
    fromQuantity,
    toQuantity,
    reason,
    backEdge,
    fromOrdinal,
    toOrdinal,
    flags: reasonIndex * 2 + Number(backEdge),
    bit: 1 << (ordinal % patternWordBits),
    block: Math.floor(ordinal / patternWordBits),
  });
}
type AxisQuantityFamily =
  | 'intrinsic'
  | 'allocated'
  | 'position'
  | 'reservation'
  | 'final-transform';

function axisPatterns(
  from: AxisQuantityFamily,
  to: AxisQuantityFamily,
  reason: GeometryDependencyEdge['reason'],
  backEdge = false,
): { readonly inline: DependencyPattern; readonly block: DependencyPattern } {
  const quantity = (
    family: AxisQuantityFamily,
    axis: 'inline' | 'block',
  ): GeometryQuantity =>
    family === 'final-transform' ? family : `${family}-${axis}`;
  return {
    inline: dependencyPattern(
      quantity(from, 'inline'),
      quantity(to, 'inline'),
      reason,
      backEdge,
    ),
    block: dependencyPattern(
      quantity(from, 'block'),
      quantity(to, 'block'),
      reason,
      backEdge,
    ),
  };
}

const dependencyPatterns = {
  containerAllocation: axisPatterns(
    'final-transform',
    'allocated',
    'container-allocation',
  ),
  hugFinalization: axisPatterns(
    'intrinsic',
    'final-transform',
    'hug-finalization',
    true,
  ),
  absoluteConstraints: dependencyPattern(
    'final-transform',
    'final-transform',
    'absolute-constraints',
    false,
  ),
  intrinsicReservation: axisPatterns(
    'intrinsic',
    'reservation',
    'reservation-finalization',
  ),
  childAllocation: axisPatterns(
    'allocated',
    'allocated',
    'container-allocation',
  ),
  flowPlacement: axisPatterns('allocated', 'position', 'flow-placement'),
  allocatedFinalization: axisPatterns(
    'allocated',
    'final-transform',
    'item-finalization',
  ),
  positionedFinalization: axisPatterns(
    'position',
    'final-transform',
    'item-finalization',
  ),
  finalReservation: axisPatterns(
    'final-transform',
    'reservation',
    'reservation-finalization',
  ),
  reservationAllocation: axisPatterns(
    'reservation',
    'allocated',
    'container-allocation',
    true,
  ),
  intrinsicHug: axisPatterns('intrinsic', 'intrinsic', 'hug-intrinsic', true),
  reservationHug: axisPatterns(
    'reservation',
    'intrinsic',
    'hug-intrinsic',
    true,
  ),
  textInlineMeasurement: dependencyPattern(
    'allocated-inline',
    'intrinsic-block',
    'text-inline-measurement',
    true,
  ),
  textBaselineMeasurement: dependencyPattern(
    'allocated-inline',
    'baseline',
    'baseline-measurement',
    true,
  ),
  parentBaselineMeasurement: dependencyPattern(
    'baseline',
    'allocated-block',
    'baseline-measurement',
    true,
  ),
};

interface CompactDependencyData {
  readonly nodeIds: string[];
  readonly bases: Map<string, number>;
  readonly edges: number[];
  readonly offsets: number[];
  readonly targets: number[];
  safeIds: boolean;
}

/** One dependency index, with a private dense representation until a public
 * edge reader needs objects. Exposure irreversibly replaces that representation;
 * it is not a cache or a second source of dependency policy. System cacheScope
 * owns its lifetime and invalidates it with the existing dependency index. */
class CompactGeometryDependencyIndex implements GeometryDependencyIndex {
  readonly depthByNodeId: GeometryNodeOrder['depthByNodeId'];
  readonly documentOrderByNodeId: GeometryNodeOrder['documentOrderByNodeId'];
  #compact: CompactDependencyData | undefined;
  #public: Omit<GeometryDependencyGraph, 'tasks'> | undefined;

  constructor(read: GeometryReadView, order: GeometryNodeOrder) {
    this.depthByNodeId = order.depthByNodeId;
    this.documentOrderByNodeId = order.documentOrderByNodeId;
    const data: CompactDependencyData = {
      nodeIds: [],
      bases: new Map(),
      edges: [],
      offsets: [],
      targets: [],
      safeIds: true,
    };
    const counts: number[] = [];
    const encode = (nodeId: string, ordinal: number): number => {
      let base = data.bases.get(nodeId);
      if (base === undefined) {
        base = data.nodeIds.length * compactQuantityCount;
        data.bases.set(nodeId, base);
        data.nodeIds[data.nodeIds.length] = nodeId;
        for (let i = 0; i < compactQuantityCount; i++) {
          counts.push(0);
        }
        if (typeof nodeId !== 'string') data.safeIds = false;
      }
      return base + ordinal;
    };
    // Numeric addresses are collision-free only for ordinary string IDs.
    // A NUL-bearing or non-string endpoint irrevocably returns to the original
    // key encoding, reconstructed from captured primitive IDs without rereads.
    let stringKeys: Set<string> | undefined;
    const numericMasks = new Map<number, number>();
    // Emission visits the same ordered pair repeatedly. This scratch belongs
    // only to this construction; no scene IDs or revisions survive the call.
    let lastFrom = -1;
    let lastTo = -1;
    let lastPairKey = 0;
    const restoreStringKeys = (): Set<string> => {
      if (stringKeys) return stringKeys;
      stringKeys = new Set();
      for (let i = 0; i < data.edges.length; i += 3) {
        const source = data.edges[i]!;
        const target = data.edges[i + 1]!;
        stringKeys.add(
          dependencyKey(
            data.nodeIds[Math.floor(source / compactQuantityCount)]!,
            compactQuantities[source % compactQuantityCount]!,
            data.nodeIds[Math.floor(target / compactQuantityCount)]!,
            compactQuantities[target % compactQuantityCount]!,
            dependencyReasons[Math.floor(data.edges[i + 2]! / 2)]!,
          ),
        );
      }
      numericMasks.clear();
      return stringKeys;
    };
    visitGeometryDependencies(
      read,
      {
        depthByNodeId: this.depthByNodeId,
        documentOrderByNodeId: this.documentOrderByNodeId,
      },
      (fromId, toId, pattern) => {
        const { fromQuantity, toQuantity, reason } = pattern;
        const unsafe =
          typeof fromId !== 'string' ||
          typeof toId !== 'string' ||
          stringIncludes(fromId, '\0') ||
          stringIncludes(toId, '\0');
        // Coercion remains before encoding, at the original emission boundary.
        if (stringKeys !== undefined || unsafe) {
          const key = dependencyKey(
            fromId,
            fromQuantity,
            toId,
            toQuantity,
            reason,
          );
          const keys = restoreStringKeys();
          if (keys.has(key)) return;
          keys.add(key);
        }
        const source = encode(fromId, pattern.fromOrdinal);
        const target = encode(toId, pattern.toOrdinal);
        if (stringKeys === undefined) {
          const fromNode =
            (source - pattern.fromOrdinal) / compactQuantityCount;
          const toNode = (target - pattern.toOrdinal) / compactQuantityCount;
          const { bit, block } = pattern;
          let pairKey = lastPairKey;
          if (fromNode !== lastFrom || toNode !== lastTo) {
            const sum = fromNode + toNode;
            pairKey = ((sum * (sum + 1)) / 2 + toNode) * patternBlockCount;
            lastFrom = fromNode;
            lastTo = toNode;
            lastPairKey = pairKey;
          }
          const key = pairKey + block;
          if (key <= 9007199254740991) {
            const previous = numericMasks.get(key) ?? 0;
            if ((previous & bit) !== 0) return;
            numericMasks.set(key, previous | bit);
          } else {
            const keys = restoreStringKeys();
            const key = dependencyKey(
              fromId,
              fromQuantity,
              toId,
              toQuantity,
              reason,
            );
            if (keys.has(key)) return;
            keys.add(key);
          }
        }
        const edge = data.edges.length;
        data.edges[edge] = source;
        data.edges[edge + 1] = target;
        data.edges[edge + 2] = pattern.flags;
        counts[source]! += 1;
      },
    );
    let total = 0;
    for (let i = 0; i < counts.length; i++) {
      data.offsets[i] = total;
      total += counts[i]!;
      counts[i] = 0;
    }
    data.offsets[counts.length] = total;
    while (data.targets.length < total) data.targets[data.targets.length] = 0;
    for (let i = 0; i < data.edges.length; i += 3) {
      const source = data.edges[i]!;
      data.targets[data.offsets[source]! + counts[source]!] =
        data.edges[i + 1]!;
      counts[source]! += 1;
    }
    this.#compact = data;
    if (!data.safeIds) this.#materialize();
  }

  get outgoing(): GeometryDependencyIndex['outgoing'] {
    return this.#materialize().outgoing;
  }

  #materialize(): Omit<GeometryDependencyGraph, 'tasks'> {
    if (this.#public) return this.#public;
    const data = this.#compact!;
    const task = (index: number): GeometryQuantityRef => ({
      nodeId: data.nodeIds[Math.floor(index / compactQuantityCount)]!,
      quantity: compactQuantities[index % compactQuantityCount]!,
    });
    const edges: GeometryDependencyEdge[] = [];
    for (let i = 0; i < data.edges.length; i += 3) {
      const flags = data.edges[i + 2]!;
      edges.push({
        from: task(data.edges[i]!),
        to: task(data.edges[i + 1]!),
        reason: dependencyReasons[Math.floor(flags / 2)]!,
        backEdge: (flags & 1) !== 0,
      });
    }
    this.#public = {
      edges,
      outgoing: indexOutgoingEdges(edges),
      depthByNodeId: this.depthByNodeId,
      documentOrderByNodeId: this.documentOrderByNodeId,
    };
    this.#compact = undefined;
    return this.#public;
  }

  static materialize(
    graph: GeometryNodeOrder,
  ): GeometryNodeOrder | Omit<GeometryDependencyGraph, 'tasks'> {
    return typeof graph === 'object' && graph !== null && #compact in graph
      ? graph.#materialize()
      : graph;
  }

  static firstTasks(
    graph: GeometryDependencyIndex,
    invalidations: readonly GeometryInvalidationFact[],
  ): GeometryQuantityRef[] | undefined {
    if (
      typeof graph !== 'object' ||
      graph === null ||
      !(#compact in graph) ||
      Object.getPrototypeOf(graph) !==
        CompactGeometryDependencyIndex.prototype ||
      Object.hasOwn(graph, 'outgoing') ||
      Object.getOwnPropertyDescriptor(
        CompactGeometryDependencyIndex.prototype,
        'outgoing',
      )?.get !== compactOutgoing
    )
      return undefined;
    const data = graph.#compact;
    if (!data) return undefined;
    const seeds = seedGeometryReachability(graph, invalidations);
    if (
      graph.#compact !== data ||
      Object.getPrototypeOf(graph) !==
        CompactGeometryDependencyIndex.prototype ||
      Object.hasOwn(graph, 'outgoing') ||
      Object.getOwnPropertyDescriptor(
        CompactGeometryDependencyIndex.prototype,
        'outgoing',
      )?.get !== compactOutgoing ||
      !data.safeIds ||
      seeds.pending.some((task) => typeof task.nodeId !== 'string')
    )
      return firstGeometryTasks(
        finishGeometryReachability(graph, seeds).queuedByNode,
      );
    // Retained CSR vectors never become receivers of borrowed array methods.
    const masks: number[] = [];
    for (let i = 0; i < data.nodeIds.length; i++) masks[i] = 0;
    const pending: number[] = [];
    const reached: number[] = [];
    const extraIds: string[] = [];
    const extraBases = new Map<string, number>();
    const count = compactQuantityCount;
    const nodeId = (index: number): string =>
      index < data.nodeIds.length
        ? data.nodeIds[index]!
        : extraIds[index - data.nodeIds.length]!;
    const baseFor = (id: string): number => {
      const known = data.bases.get(id) ?? extraBases.get(id);
      if (known !== undefined) return known;
      const base = (data.nodeIds.length + extraIds.length) * count;
      extraIds.push(id);
      masks.push(0);
      extraBases.set(id, base);
      return base;
    };
    const enqueue = (task: number): void => {
      const node = Math.floor(task / count);
      const bit = 1 << (task % count);
      const previous = masks[node] ?? 0;
      if (previous & bit) return;
      if (!previous) reached.push(node);
      masks[node] = previous | bit;
      pending.push(task);
    };
    for (const task of seeds.pending)
      enqueue(baseFor(task.nodeId) + quantityOrdinal.get(task.quantity)!);
    for (let i = 0; i < pending.length; i++) {
      const task = pending[i]!;
      const start = data.offsets[task];
      if (start === undefined) continue;
      for (let edge = start; edge < data.offsets[task + 1]!; edge++)
        enqueue(data.targets[edge]!);
    }
    return reached.map((node) => ({
      nodeId: nodeId(node),
      quantity: quantitiesInTaskGroupOrder.find(
        (quantity) =>
          (masks[node]! & (1 << quantityOrdinal.get(quantity)!)) !== 0,
      )!,
    }));
  }
}

const compactOutgoing = Object.getOwnPropertyDescriptor(
  CompactGeometryDependencyIndex.prototype,
  'outgoing',
)!.get;

/** Capture at the same read boundary as the object graph; diagnostics can
 * materialize those captured scalars without reading live nodes again. */
export function buildCompactGeometryDependencies(
  read: GeometryReadView,
  order: GeometryNodeOrder,
): GeometryDependencyIndex {
  return new CompactGeometryDependencyIndex(read, order);
}

/** Foreign projection methods receive the original public dependency shape. */
export function materializeGeometryDependencies(
  graph: GeometryNodeOrder,
): GeometryNodeOrder {
  return CompactGeometryDependencyIndex.materialize(graph);
}

function firstGeometryTasks(
  queuedByNode: ReadonlyMap<string, number>,
): GeometryQuantityRef[] {
  return [...queuedByNode].map(([nodeId, mask]) => ({
    nodeId,
    quantity: quantitiesInTaskGroupOrder.find(
      (quantity) => (mask & (1 << quantityOrdinal.get(quantity)!)) !== 0,
    )!,
  }));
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
  // Preserve the collapsed task order, including comparator ties.
  const firstTasks =
    CompactGeometryDependencyIndex.firstTasks(graph, invalidations) ??
    firstGeometryTasks(
      collectGeometryReachability(graph, invalidations).queuedByNode,
    );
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
