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
    node.components.children?.flexLayout != null || isAutoFittingContainer(node)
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
  visit?: (id: string, node: BaseNode) => void,
): {
  readonly nodeIds: readonly string[];
  readonly depthByNodeId: ReadonlyMap<string, number>;
  readonly documentOrderByNodeId: ReadonlyMap<string, number>;
  /** Each node is the child of one parent at most, so its edges are written once. */
  readonly isForest: boolean;
} {
  const nodeIds: string[] = [];
  const depthByNodeId = new Map<string, number>();
  const documentOrderByNodeId = new Map<string, number>();
  let isForest = true;
  const pending = [...rootIds].reverse();
  const depths = pending.map(() => 0);
  while (pending.length > 0) {
    const id = pending.pop()!;
    const depth = depths.pop()!;
    if (depthByNodeId.has(id)) {
      isForest = false;
      continue;
    }
    const node = read.getNode(id);
    if (!node) continue;
    visit?.(id, node);
    depthByNodeId.set(id, depth);
    documentOrderByNodeId.set(id, nodeIds.length);
    nodeIds.push(id);
    const childIds = read.getChildIds(id);
    for (let index = childIds.length - 1; index >= 0; index -= 1) {
      pending.push(childIds[index]!);
      depths.push(depth + 1);
    }
  }
  return { nodeIds, depthByNodeId, documentOrderByNodeId, isForest };
}

function axisSizing(
  parent: BaseNode,
  axis: 'inline' | 'block',
): 'fixed' | 'hug' {
  const flex = parent.components.children?.flexLayout;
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
 * min/max bound or a text run leaves the node's signature, and so every edge
 * it takes part in, exactly as it was.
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
  const signature = [
    children ? 'c' : '-',
    containerReadsChildren(node) ? 'r' : '-',
    flex
      ? `${flex.direction}:${flex.sizing.horizontal}:${flex.sizing.vertical}`
      : '-',
    node.components.layoutChild?.participation === 'absolute' ? 'a' : '-',
    hasComponent(node, 'text') ? 't' : '-',
  ].join('|');
  // The index keeps one signature per node; there are only a few dozen
  // distinct ones, so every node shares its value's single string.
  let interned = INTERNED_SIGNATURES.get(signature);
  if (interned === undefined) {
    interned = signature;
    INTERNED_SIGNATURES.set(signature, signature);
  }
  return interned;
}

/**
 * Every distinct edge signature. Finite by construction (five fields of a few
 * values each: at most 2 × 2 × 9 × 2 × 2), so it needs no lifecycle scope.
 */
const INTERNED_SIGNATURES = new Map<string, string>();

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

type AddGeometryEdge = (
  fromId: string,
  from: GeometryQuantity,
  toId: string,
  to: GeometryQuantity,
  reason: GeometryDependencyEdge['reason'],
  backEdge?: boolean,
) => void;

/**
 * Write the forest directly into the adjacency index. `outgoing` holds no
 * edge of these nodes yet. No edge object survives this walk.
 */
function collectGeometryDependencies(
  read: GeometryReadView,
  rootIds: readonly string[],
  outgoing = new PackedDependencyEdges(),
) {
  const signatures = new Map<string, string>();
  const samples = new Map<string, BaseNode>();
  const { nodeIds, depthByNodeId, documentOrderByNodeId, isForest } =
    collectNodeOrder(read, rootIds, (id, node) => {
      const signature = geometryEdgeSignature(node);
      signatures.set(id, signature);
      if (!samples.has(signature)) samples.set(signature, node);
    });
  if (isForest)
    outgoing.writeForest(read, nodeIds, signatures, edgeTemplates(samples));
  else
    outgoing.append((addEdge) =>
      writeGeometryEdges(read, nodeIds, signatures, addEdge),
    );
  return {
    nodeIds,
    depthByNodeId,
    documentOrderByNodeId,
    outgoing,
    signatures,
  };
}

function writeGeometryEdges(
  read: GeometryReadView,
  nodeIds: readonly string[],
  signatures: Map<string, string>,
  addEdge: AddGeometryEdge,
): void {
  for (const parentId of nodeIds) {
    const parent = read.getNode(parentId);
    if (parent) signatures.set(parentId, geometryEdgeSignature(parent));
    if (!parent?.components.children) continue;
    writeContainerEdges(parentId, parent, addEdge);
    for (const childId of read.getChildIds(parentId)) {
      const child = read.getNode(childId);
      if (child) writeChildEdges(parentId, parent, childId, child, addEdge);
    }
  }
}

/** The edges a container has with itself. */
function writeContainerEdges(
  parentId: string,
  parent: BaseNode,
  addEdge: AddGeometryEdge,
): void {
  for (const axis of ['inline', 'block'] as const) {
    addEdge(
      parentId,
      'final-transform',
      parentId,
      `allocated-${axis}`,
      'container-allocation',
    );
    if (axisSizing(parent, axis) === 'hug') {
      addEdge(
        parentId,
        `intrinsic-${axis}`,
        parentId,
        'final-transform',
        'hug-finalization',
        true,
      );
    }
  }
}

/** The edges between a container and one child, and those of the child with itself. */
function writeChildEdges(
  parentId: string,
  parent: BaseNode,
  childId: string,
  child: BaseNode,
  addEdge: AddGeometryEdge,
): void {
  const readsChildren = containerReadsChildren(parent);
  const flow = parent.components.children?.flexLayout != null;
  const absolute = child.components.layoutChild?.participation === 'absolute';
  if (absolute) {
    addEdge(
      parentId,
      'final-transform',
      childId,
      'final-transform',
      'absolute-constraints',
    );
    return;
  }
  for (const axis of ['inline', 'block'] as const) {
    addEdge(
      childId,
      `intrinsic-${axis}`,
      childId,
      `reservation-${axis}`,
      'reservation-finalization',
    );
    addEdge(
      parentId,
      `allocated-${axis}`,
      childId,
      `allocated-${axis}`,
      'container-allocation',
    );
    addEdge(
      parentId,
      `allocated-${axis}`,
      childId,
      `position-${axis}`,
      'flow-placement',
    );
    addEdge(
      childId,
      `allocated-${axis}`,
      childId,
      'final-transform',
      'item-finalization',
    );
    addEdge(
      childId,
      `position-${axis}`,
      childId,
      'final-transform',
      'item-finalization',
    );
    addEdge(
      childId,
      'final-transform',
      childId,
      `reservation-${axis}`,
      'reservation-finalization',
    );
    if (readsChildren)
      addEdge(
        childId,
        `reservation-${axis}`,
        parentId,
        `allocated-${axis}`,
        'container-allocation',
        true,
      );
    if (axisSizing(parent, axis) === 'hug') {
      addEdge(
        childId,
        `intrinsic-${axis}`,
        parentId,
        `intrinsic-${axis}`,
        'hug-intrinsic',
        true,
      );
      addEdge(
        childId,
        `reservation-${axis}`,
        parentId,
        `intrinsic-${axis}`,
        'hug-intrinsic',
        true,
      );
    }
  }
  if (hasComponent(child, 'text')) {
    addEdge(
      childId,
      'allocated-inline',
      childId,
      'intrinsic-block',
      'text-inline-measurement',
      true,
    );
    addEdge(
      childId,
      'allocated-inline',
      childId,
      'baseline',
      'baseline-measurement',
      true,
    );
    // Baseline alignment belongs to Flex flow.
    if (flow)
      addEdge(
        childId,
        'baseline',
        parentId,
        'allocated-block',
        'baseline-measurement',
        true,
      );
  }
}

/** What one child adds to the index, with the places its two ids go to left open. */
interface ChildEdgeTemplate {
  /** Fields of the edges its container has to it. */
  readonly fromParent: readonly number[];
  /** Its own record behind its neighbours, and whether its container is one. */
  readonly own: readonly number[];
  readonly reachesParent: boolean;
}

interface EdgeTemplates {
  /** Fields of a container's edges to itself; `undefined` for a node that holds no children. */
  container(signature: string): readonly number[] | undefined;
  child(parentSignature: string, childSignature: string): ChildEdgeTemplate;
}

/**
 * Two nodes with the same {@link geometryEdgeSignature} have the same edges,
 * and a page has a few dozen signatures at most. So the edges of each pair are
 * derived once, from the first nodes that carry them, and copied for the rest.
 */
function edgeTemplates(samples: ReadonlyMap<string, BaseNode>): EdgeTemplates {
  const containers = new Map<string, readonly number[] | undefined>();
  const children = new Map<string, Map<string, ChildEdgeTemplate>>();
  return {
    container(signature) {
      if (containers.has(signature)) return containers.get(signature);
      const node = samples.get(signature)!;
      let fields: number[] | undefined;
      if (node.components.children) {
        const own: number[] = (fields = []);
        writeContainerEdges('', node, (_from, from, _to, to, reason, back) => {
          own.push(edgeFields(from, to, reason, back));
        });
      }
      containers.set(signature, fields);
      return fields;
    },
    child(parentSignature, childSignature) {
      let byChild = children.get(parentSignature);
      if (!byChild) children.set(parentSignature, (byChild = new Map()));
      let template = byChild.get(childSignature);
      if (!template) {
        const fromParent: number[] = [];
        const own: number[] = [];
        let reachesParent = false;
        writeChildEdges(
          'parent',
          samples.get(parentSignature)!,
          'child',
          samples.get(childSignature)!,
          (source, from, target, to, reason, back) => {
            const fields = edgeFields(from, to, reason, back);
            if (source === 'parent') fromParent.push(fields);
            else if (target === 'child') own.push(fields);
            else {
              reachesParent = true;
              own.push(TARGET_STRIDE + fields);
            }
          },
        );
        template = { fromParent, own, reachesParent };
        byChild.set(childSignature, template);
      }
      return template;
    },
  };
}

const EDGE_REASONS = [
  'container-allocation',
  'flow-placement',
  'item-finalization',
  'reservation-finalization',
  'hug-intrinsic',
  'hug-finalization',
  'text-inline-measurement',
  'baseline-measurement',
  'absolute-constraints',
] as const satisfies readonly GeometryDependencyEdge['reason'][];

const reasonOrdinal = new Map<GeometryDependencyEdge['reason'], number>(
  EDGE_REASONS.map((reason, index) => [reason, index]),
);

// One edge is one small integer: from quantity, to quantity, reason and the
// back-edge flag in the low 13 bits, the target's slot among the node's
// neighbours above them. Every value stays a small integer.
const QUANTITY_BITS = 4;
const REASON_BITS = 4;
const TARGET_STRIDE = 2 ** (QUANTITY_BITS * 2 + REASON_BITS + 1);

/** Everything of an edge but its target. */
function edgeFields(
  from: GeometryQuantity,
  to: GeometryQuantity,
  reason: GeometryDependencyEdge['reason'],
  backEdge = false,
): number {
  return (
    quantityOrdinal.get(from)! |
    (quantityOrdinal.get(to)! << QUANTITY_BITS) |
    (reasonOrdinal.get(reason)! << (QUANTITY_BITS * 2)) |
    ((backEdge ? 1 : 0) << (QUANTITY_BITS * 2 + REASON_BITS))
  );
}

/**
 * The outgoing edges of an index, keyed like a `Map` by `taskKey` and stored
 * one packed array per source node: the node's neighbours (itself, its
 * parent, its children) first, then one integer per edge. An edge object is
 * built only when a planner asks for a task's edges.
 *
 * Why: an edge object with its two endpoint references was ~16 objects per
 * flow child, ~420k live objects on a 10k-node page; about 8% of the whole
 * heap. WebKit runs a synchronous full GC every few seconds whose pause is the
 * marking of every live object, and that pause is a visible stall during a
 * pan or zoom. Packed, a node costs one array.
 *
 * Edges of one source keep their insertion order. Owner: the dependency index
 * that holds it; it lives and is rebuilt with that index.
 */
interface MutableQuantityRef {
  nodeId: string;
  quantity: GeometryQuantity;
}
/** The one edge view {@link PackedDependencyEdges.forEachEdge} lends a visitor. */
const SCRATCH_EDGE: {
  from: MutableQuantityRef;
  to: MutableQuantityRef;
  reason: GeometryDependencyEdge['reason'];
  backEdge: boolean;
} = {
  from: { nodeId: '', quantity: GEOMETRY_QUANTITIES[0]! },
  to: { nodeId: '', quantity: GEOMETRY_QUANTITIES[0]! },
  reason: EDGE_REASONS[0]!,
  backEdge: false,
};

/**
 * Every edge leaving `task` in `index`, in no particular order, through a
 * reused edge view (copy what you keep).
 */
export function forEachOutgoingEdge(
  index: GeometryDependencyIndex,
  task: GeometryQuantityRef,
  visit: (edge: GeometryDependencyEdge) => void,
): void {
  if (index.outgoing instanceof PackedDependencyEdges) {
    index.outgoing.forEachEdge(task.nodeId, task.quantity, visit);
    return;
  }
  for (const edge of index.outgoing.get(taskKey(task)) ?? []) visit(edge);
}

export class PackedDependencyEdges implements ReadonlyMap<
  string,
  readonly GeometryDependencyEdge[]
> {
  /** Per source node: neighbour count, the neighbours, then the edge codes. */
  private readonly byNode = new Map<string, (string | number)[]>();
  /** Canonical list order, applied on the first ORDERED read (`get`, iteration). */
  private pendingOrder: (() => void) | null = null;

  /** Gather neighbours before writing a source record, so wide containers stay linear. */
  append(write: (add: AddGeometryEdge) => void): void {
    this.pendingOrder = null;
    // Gathered per source first and written once: inserting a neighbour into
    // a written record would shift its codes, quadratic for a wide container.
    const pending = new Map<
      string,
      { targets: string[]; slots: Map<string, number>; codes: number[] }
    >();
    write((source, from, target, to, reason, backEdge = false) => {
      let entry = pending.get(source);
      if (!entry) {
        const record = this.byNode.get(source);
        const neighbours = record ? (record[0] as number) : 0;
        const targets = record
          ? (record.slice(1, 1 + neighbours) as string[])
          : [source];
        entry = {
          targets,
          slots: new Map(targets.map((id, slot) => [id, slot])),
          codes: record ? (record.slice(1 + neighbours) as number[]) : [],
        };
        pending.set(source, entry);
      }
      let slot = entry.slots.get(target);
      if (slot === undefined) {
        slot = entry.targets.length;
        entry.targets.push(target);
        entry.slots.set(target, slot);
      }
      const fields = edgeFields(from, to, reason, backEdge);
      // Bitwise operators truncate to 32 bits. Keep the target slot in the
      // number's high bits so a container can address every indexed child.
      entry.codes.push(slot * TARGET_STRIDE + fields);
    });
    for (const [source, { targets, codes }] of pending) {
      const record: (string | number)[] = [targets.length];
      for (const target of targets) record.push(target);
      for (const code of codes) record.push(code);
      this.byNode.set(source, record);
    }
  }

  /**
   * Write every record of whole subtrees this index holds nothing of yet:
   * what {@link append} makes of {@link writeGeometryEdges}, without a lookup
   * per edge. `nodeIds` has each container before its children.
   */
  writeForest(
    read: GeometryReadView,
    nodeIds: readonly string[],
    signatures: ReadonlyMap<string, string>,
    templates: EdgeTemplates,
  ): void {
    this.pendingOrder = null;
    for (const parentId of nodeIds) {
      const signature = signatures.get(parentId)!;
      const container = templates.container(signature);
      if (container === undefined) continue;
      // As a child it may have a record already, which its own edges follow.
      const before = this.byNode.get(parentId);
      const codesAt = before ? 1 + (before[0] as number) : 0;
      const record = before ? before.slice(0, codesAt) : [1, parentId];
      const codes = before ? (before.slice(codesAt) as number[]) : [];
      this.byNode.set(parentId, record);
      for (const fields of container) codes.push(fields);
      for (const childId of read.getChildIds(parentId)) {
        const childSignature = signatures.get(childId);
        if (childSignature === undefined) continue;
        const { fromParent, own, reachesParent } = templates.child(
          signature,
          childSignature,
        );
        const target = (record.length - 1) * TARGET_STRIDE;
        record.push(childId);
        for (const fields of fromParent) codes.push(target + fields);
        if (own.length > 0)
          this.byNode.set(
            childId,
            reachesParent
              ? [2, childId, parentId, ...own]
              : [1, childId, ...own],
          );
      }
      record[0] = record.length - 1;
      for (const code of codes) record.push(code);
    }
  }

  /**
   * Canonical order within each outgoing list, deferred until an ordered read.
   * The full edge vector can then be read in task order without keeping a
   * second copy of the adjacency data; readers that ignore order never pay it.
   */
  deferOrderByTask(
    rank: (id: string, quantity: GeometryQuantity) => number,
    compareIds: (left: string, right: string) => number,
  ): void {
    this.pendingOrder = () => this.orderByTask(rank, compareIds);
  }

  /** Keep every list in build order: a re-indexed forest never orders them. */
  discardOrder(): void {
    this.pendingOrder = null;
  }

  private settleOrder(): void {
    const order = this.pendingOrder;
    if (order === null) return;
    order();
    this.pendingOrder = null;
  }

  /** Apply the canonical order now. */
  orderByTask(
    rank: (id: string, quantity: GeometryQuantity) => number,
    compareIds: (left: string, right: string) => number,
  ): void {
    this.pendingOrder = null;
    const mask = (1 << QUANTITY_BITS) - 1;
    for (const [id, record] of this.byNode) {
      const start = 1 + (record[0] as number);
      const codes = record.slice(start) as number[];
      const targetRank = (code: number) =>
        rank(
          record[1 + Math.floor(code / TARGET_STRIDE)] as string,
          GEOMETRY_QUANTITIES[(code >>> QUANTITY_BITS) & mask]!,
        );
      const reason = (code: number) =>
        EDGE_REASONS[
          (code >>> (2 * QUANTITY_BITS)) & ((1 << REASON_BITS) - 1)
        ]!;
      codes.sort(
        (left, right) =>
          rank(id, GEOMETRY_QUANTITIES[left & mask]!) -
            rank(id, GEOMETRY_QUANTITIES[right & mask]!) ||
          targetRank(left) - targetRank(right) ||
          compareIds(reason(left), reason(right)),
      );
      for (let i = 0; i < codes.length; i++) record[start + i] = codes[i]!;
    }
  }

  /**
   * Take over every record of `other`, whose sources this index does not
   * hold (a subtree indexed on its own): the records it would have built.
   */
  adoptRecords(other: PackedDependencyEdges): void {
    this.pendingOrder = null;
    for (const [nodeId, record] of other.byNode)
      this.byNode.set(nodeId, record);
    other.byNode.clear();
  }

  /** Forget every edge leaving `nodeId`. */
  deleteNode(nodeId: string): void {
    this.pendingOrder = null;
    this.byNode.delete(nodeId);
  }

  /**
   * Visit every edge leaving `(nodeId, quantity)`, in no particular order,
   * through ONE reused edge view: copy what you keep. Allocates nothing per
   * edge and never forces the deferred order: the closure walk's lookup.
   */
  forEachEdge(
    nodeId: string,
    quantity: GeometryQuantity,
    visit: (edge: GeometryDependencyEdge) => void,
  ): void {
    const fromOrdinal = quantityOrdinal.get(quantity);
    const record = this.byNode.get(nodeId);
    if (fromOrdinal === undefined || !record) return;
    const neighbours = record[0] as number;
    const quantityMask = (1 << QUANTITY_BITS) - 1;
    const edge = SCRATCH_EDGE;
    edge.from.nodeId = nodeId;
    edge.from.quantity = quantity;
    for (let index = 1 + neighbours; index < record.length; index += 1) {
      const code = record[index] as number;
      if ((code & quantityMask) !== fromOrdinal) continue;
      edge.to.nodeId = record[1 + Math.floor(code / TARGET_STRIDE)] as string;
      edge.to.quantity =
        GEOMETRY_QUANTITIES[(code >>> QUANTITY_BITS) & quantityMask]!;
      edge.reason =
        EDGE_REASONS[
          (code >>> (QUANTITY_BITS * 2)) & ((1 << REASON_BITS) - 1)
        ]!;
      edge.backEdge = ((code >>> (QUANTITY_BITS * 2 + REASON_BITS)) & 1) === 1;
      visit(edge);
    }
  }

  get(key: string): readonly GeometryDependencyEdge[] | undefined {
    this.settleOrder();
    const separator = key.lastIndexOf('\u0000');
    if (separator < 0) return undefined;
    const nodeId = key.slice(0, separator);
    const fromOrdinal = quantityOrdinal.get(
      key.slice(separator + 1) as GeometryQuantity,
    );
    const record = this.byNode.get(nodeId);
    if (fromOrdinal === undefined || !record) return undefined;
    return this.edgesOf(nodeId, record, fromOrdinal);
  }

  has(key: string): boolean {
    return this.get(key) !== undefined;
  }

  get size(): number {
    let size = 0;
    for (const record of this.byNode.values())
      size += this.fromOrdinals(record).size;
    return size;
  }

  *entries(): MapIterator<[string, readonly GeometryDependencyEdge[]]> {
    this.settleOrder();
    for (const [nodeId, record] of this.byNode) {
      for (const ordinal of this.fromOrdinals(record)) {
        yield [
          taskKey({ nodeId, quantity: GEOMETRY_QUANTITIES[ordinal]! }),
          this.edgesOf(nodeId, record, ordinal)!,
        ];
      }
    }
  }

  *keys(): MapIterator<string> {
    for (const [key] of this.entries()) yield key;
  }

  *values(): MapIterator<readonly GeometryDependencyEdge[]> {
    for (const [, edges] of this.entries()) yield edges;
  }

  [Symbol.iterator](): MapIterator<
    [string, readonly GeometryDependencyEdge[]]
  > {
    return this.entries();
  }

  forEach(
    callback: (
      value: readonly GeometryDependencyEdge[],
      key: string,
      map: ReadonlyMap<string, readonly GeometryDependencyEdge[]>,
    ) => void,
    thisArg?: unknown,
  ): void {
    for (const [key, edges] of this.entries())
      callback.call(thisArg, edges, key, this);
  }

  private fromOrdinals(record: readonly (string | number)[]): Set<number> {
    const ordinals = new Set<number>();
    for (let index = 1 + (record[0] as number); index < record.length; index++)
      ordinals.add((record[index] as number) & ((1 << QUANTITY_BITS) - 1));
    return ordinals;
  }

  private edgesOf(
    nodeId: string,
    record: readonly (string | number)[],
    fromOrdinal: number,
  ): readonly GeometryDependencyEdge[] | undefined {
    const neighbours = record[0] as number;
    const quantityMask = (1 << QUANTITY_BITS) - 1;
    let from: GeometryQuantityRef | undefined;
    let edges: GeometryDependencyEdge[] | undefined;
    for (let index = 1 + neighbours; index < record.length; index += 1) {
      const code = record[index] as number;
      if ((code & quantityMask) !== fromOrdinal) continue;
      from ??= { nodeId, quantity: GEOMETRY_QUANTITIES[fromOrdinal]! };
      (edges ??= []).push({
        from,
        to: {
          nodeId: record[1 + Math.floor(code / TARGET_STRIDE)] as string,
          quantity:
            GEOMETRY_QUANTITIES[(code >>> QUANTITY_BITS) & quantityMask]!,
        },
        reason:
          EDGE_REASONS[
            (code >>> (QUANTITY_BITS * 2)) & ((1 << REASON_BITS) - 1)
          ]!,
        backEdge: ((code >>> (QUANTITY_BITS * 2 + REASON_BITS)) & 1) === 1,
      });
    }
    return edges;
  }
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
  const { depthByNodeId, documentOrderByNodeId, outgoing, signatures } =
    collectGeometryDependencies(read, rootIds);
  return {
    outgoing,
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
  private readonly outgoing: PackedDependencyEdges;
  private readonly depthByNodeId: Map<string, number>;
  private readonly documentOrderByNodeId = new Map<string, number>();
  private readonly rootByNodeId = new Map<string, string>();
  /** Each indexed node's parent when last indexed: a moved node's old parent re-indexes too. */
  private readonly parentByNodeId = new Map<string, string | null>();
  private readonly edgeSignatureByNodeId: Map<string, string>;
  private readonly membersByRoot = new Map<string, readonly string[]>();
  private readonly ordinalByRoot = new Map<string, number>();
  private nextOrdinal = 0;
  readonly index: GeometryDependencyIndex;

  private constructor(
    outgoing = new PackedDependencyEdges(),
    depthByNodeId = new Map<string, number>(),
    edgeSignatureByNodeId = new Map<string, string>(),
  ) {
    this.outgoing = outgoing;
    this.depthByNodeId = depthByNodeId;
    this.edgeSignatureByNodeId = edgeSignatureByNodeId;
    this.index = {
      outgoing,
      depthByNodeId,
      documentOrderByNodeId: this.documentOrderByNodeId,
      edgeSignatureByNodeId,
    };
  }

  static build(read: GeometryReadView): GeometryDependencyForest {
    const forest = new GeometryDependencyForest();
    forest.replaceRoots(read, read.getRootIds());
    return forest;
  }

  /**
   * The forest of a whole-page index that was just built, without indexing
   * the page a second time: the first structural edit after a whole-scene
   * projection otherwise re-derived every edge of the page (about a second
   * on a 100k-node page). Takes `index`'s maps over: the caller must not
   * read `index` again, only this forest's.
   *
   * `index` must cover every page root and be in document order, which is
   * what {@link buildGeometryDependencyGraph} and
   * {@link buildGeometryDependencyIndex} produce over a page's roots: a node
   * of depth 0 opens a root and the nodes after it are that root's subtree.
   * Returns `null` for an index without edge signatures.
   */
  static adopt(
    index: GeometryDependencyIndex,
  ): GeometryDependencyForest | null {
    if (
      !index.edgeSignatureByNodeId ||
      !(index.outgoing instanceof PackedDependencyEdges)
    )
      return null;
    // The forest re-indexes roots in place and never orders its lists.
    index.outgoing.discardOrder();
    const forest = new GeometryDependencyForest(
      index.outgoing,
      index.depthByNodeId as Map<string, number>,
      index.edgeSignatureByNodeId as Map<string, string>,
    );
    let rootId: string | undefined;
    let ordinal = 0;
    let members: string[] = [];
    // Pre-order: a node's parent is the last node seen one level up.
    const ancestors: string[] = [];
    for (const [nodeId, depth] of index.depthByNodeId) {
      ancestors.length = depth;
      forest.parentByNodeId.set(
        nodeId,
        depth === 0 ? null : (ancestors[depth - 1] ?? null),
      );
      ancestors.push(nodeId);
      if (depth === 0) {
        rootId = nodeId;
        ordinal = forest.nextOrdinal++;
        forest.ordinalByRoot.set(nodeId, ordinal);
        members = [];
        forest.membersByRoot.set(nodeId, members);
      }
      if (rootId === undefined) return null;
      forest.documentOrderByNodeId.set(
        nodeId,
        ordinal * ROOT_ORDER_STRIDE + members.length,
      );
      forest.rootByNodeId.set(nodeId, rootId);
      members.push(nodeId);
    }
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
  replaceRoots(
    read: GeometryReadView,
    rootIds: Iterable<string>,
    /** A root's subtree indexed ahead, when it still stands in `read`. */
    prepared?: (rootId: string) => PreparedDependencyRoot | undefined,
    /**
     * Every node whose own state, place or parent changed since it was
     * indexed. Given, a root that stays a page root re-writes only the edges
     * those changes can move instead of its whole subtree.
     */
    changedIds?: ReadonlySet<string>,
  ): void {
    const all = [...new Set(rootIds)];
    const incremental =
      changedIds === undefined
        ? []
        : all.filter((rootId) => this.canUpdateRoot(read, rootId, prepared));
    // Another root can index a moved node before its old root processes it.
    const priorParents = new Map<string, string>();
    if (incremental.length > 1 && changedIds) {
      for (const id of changedIds) {
        const parent = this.parentByNodeId.get(id);
        if (parent != null) priorParents.set(id, parent);
      }
    }
    const roots = all.filter((rootId) => !incremental.includes(rootId));
    // Remove every touched subtree first, so a node moving between two of
    // them is not deleted again after its new subtree added it.
    for (const rootId of roots) {
      for (const nodeId of this.membersByRoot.get(rootId) ?? []) {
        this.outgoing.deleteNode(nodeId);
        this.depthByNodeId.delete(nodeId);
        this.documentOrderByNodeId.delete(nodeId);
        this.rootByNodeId.delete(nodeId);
        this.parentByNodeId.delete(nodeId);
        this.edgeSignatureByNodeId.delete(nodeId);
      }
      this.membersByRoot.delete(rootId);
    }
    for (const rootId of incremental)
      this.updateRoot(read, rootId, changedIds!, priorParents);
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
      const ahead = prepared?.(rootId);
      if (ahead !== undefined && ahead.install(this.outgoing)) {
        const nodeIds = ahead.nodeIds;
        for (const [nodeId, signature] of ahead.signatures)
          this.edgeSignatureByNodeId.set(nodeId, signature);
        for (let place = 0; place < nodeIds.length; place += 1) {
          const nodeId = nodeIds[place]!;
          this.depthByNodeId.set(nodeId, ahead.depthByNodeId.get(nodeId)!);
          this.documentOrderByNodeId.set(
            nodeId,
            ordinal * ROOT_ORDER_STRIDE + place,
          );
          this.rootByNodeId.set(nodeId, rootId);
          this.parentByNodeId.set(nodeId, read.getParentId(nodeId) ?? null);
        }
        this.membersByRoot.set(rootId, nodeIds);
        continue;
      }
      const { nodeIds, depthByNodeId, documentOrderByNodeId, signatures } =
        collectGeometryDependencies(read, [rootId], this.outgoing);
      for (const [nodeId, signature] of signatures)
        this.edgeSignatureByNodeId.set(nodeId, signature);
      for (const nodeId of nodeIds) {
        this.depthByNodeId.set(nodeId, depthByNodeId.get(nodeId)!);
        this.documentOrderByNodeId.set(
          nodeId,
          ordinal * ROOT_ORDER_STRIDE + documentOrderByNodeId.get(nodeId)!,
        );
        this.rootByNodeId.set(nodeId, rootId);
        this.parentByNodeId.set(nodeId, read.getParentId(nodeId) ?? null);
      }
      this.membersByRoot.set(rootId, nodeIds);
    }
  }

  /**
   * Re-index one root that stays a page root by re-writing only the records
   * `changedIds` can reach: a node's edges are read from its own signature,
   * its parent's and its children's, so the changed nodes, their parents
   * (before and after) and, where a node's signature changed, its children are
   * all that can differ. Order and
   * depth are re-walked for the whole subtree (map writes, no edges). Only
   * for a root {@link canUpdateRoot} admits: indexed already, still a page
   * root, not prepared ahead.
   */
  private canUpdateRoot(
    read: GeometryReadView,
    rootId: string,
    prepared:
      ((rootId: string) => PreparedDependencyRoot | undefined) | undefined,
  ): boolean {
    return (
      this.membersByRoot.has(rootId) &&
      this.ordinalByRoot.has(rootId) &&
      read.getNode(rootId) !== undefined &&
      read.getParentId(rootId) == null &&
      prepared?.(rootId) === undefined
    );
  }

  private updateRoot(
    read: GeometryReadView,
    rootId: string,
    changedIds: ReadonlySet<string>,
    priorParents: ReadonlyMap<string, string>,
  ): void {
    const oldMembers = this.membersByRoot.get(rootId)!;
    const ordinal = this.ordinalByRoot.get(rootId)!;
    const { nodeIds, depthByNodeId } = collectNodeOrder(read, [rootId]);
    const present = new Set(nodeIds);
    const rewrite = new Set<string>();
    const touch = (id: string | null | undefined) => {
      if (id != null && present.has(id)) rewrite.add(id);
    };
    for (const id of oldMembers) {
      if (present.has(id)) continue;
      // Gone from this subtree: its old parent loses a child.
      touch(priorParents.get(id) ?? this.parentByNodeId.get(id));
      if (this.rootByNodeId.get(id) === rootId) {
        this.outgoing.deleteNode(id);
        this.depthByNodeId.delete(id);
        this.documentOrderByNodeId.delete(id);
        this.rootByNodeId.delete(id);
        this.parentByNodeId.delete(id);
        this.edgeSignatureByNodeId.delete(id);
      }
    }
    for (const id of nodeIds) {
      const parentId = read.getParentId(id) ?? null;
      const indexed = this.rootByNodeId.get(id) === rootId;
      if (
        !indexed ||
        changedIds.has(id) ||
        this.parentByNodeId.get(id) !== parentId
      ) {
        touch(id);
        touch(parentId);
        if (indexed) touch(this.parentByNodeId.get(id));
        // A child's edges read its container's signature, never its siblings:
        // one that gained or lost a child leaves the others' edges exact.
        const node = read.getNode(id)!;
        if (
          !indexed ||
          this.edgeSignatureByNodeId.get(id) !== geometryEdgeSignature(node)
        )
          for (const childId of read.getChildIds(id)) touch(childId);
      }
    }
    for (const id of rewrite) this.outgoing.deleteNode(id);
    // A parent's pass writes its own record and its children's; keep only the
    // records being re-written, in document order so each keeps its build order.
    const writers = new Set<string>();
    for (const id of nodeIds) {
      if (!rewrite.has(id)) continue;
      const parentId = read.getParentId(id);
      if (parentId != null) writers.add(parentId);
      writers.add(id);
    }
    const ordered = nodeIds.filter((id) => writers.has(id));
    const signatures = new Map<string, string>();
    this.outgoing.append((addEdge) =>
      writeGeometryEdges(read, ordered, signatures, (source, ...rest) => {
        if (rewrite.has(source)) addEdge(source, ...rest);
      }),
    );
    for (const id of rewrite) {
      const signature = signatures.get(id);
      if (signature !== undefined)
        this.edgeSignatureByNodeId.set(id, signature);
    }
    for (let place = 0; place < nodeIds.length; place += 1) {
      const id = nodeIds[place]!;
      this.depthByNodeId.set(id, depthByNodeId.get(id)!);
      this.documentOrderByNodeId.set(id, ordinal * ROOT_ORDER_STRIDE + place);
      this.rootByNodeId.set(id, rootId);
      this.parentByNodeId.set(id, read.getParentId(id) ?? null);
    }
    this.membersByRoot.set(rootId, nodeIds);
  }
}

/** Nodes one step of {@link PreparedDependencyRoot} handles between deadline checks. */
const PREPARE_STEP_NODES = 32;

/**
 * One page root's subtree indexed ahead of the frame that re-indexes it (a
 * landing, prepared off-screen), in deadline-bounded steps:
 * {@link GeometryDependencyForest.replaceRoots} installs it instead of
 * walking the subtree again. Its records are exactly what that walk builds:
 * the same nodes in the same order, edges written by the same function.
 *
 * It holds while nothing its edges were derived from changed; the owner
 * reports changes (`touch`) and the install checks each touched node
 * against the read it is installed under (`stands`).
 */
export class PreparedDependencyRoot {
  readonly rootId: string;
  readonly nodeIds: string[] = [];
  readonly depthByNodeId = new Map<string, number>();
  readonly signatures = new Map<string, string>();
  /** Nodes whose answers depend on more than their own node: instances. */
  private readonly instances = new Set<string>();
  private readonly parentByNodeId = new Map<string, string | null>();
  private readonly childIdsByNodeId = new Map<string, readonly string[]>();
  private readonly outgoing = new PackedDependencyEdges();
  private readonly walk: { id: string; depth: number }[];
  private readonly seen = new Set<string>();
  private written = 0;
  private readonly touched = new Set<string>();
  private installed = false;

  constructor(rootId: string) {
    this.rootId = rootId;
    this.walk = [{ id: rootId, depth: 0 }];
  }

  get done(): boolean {
    return this.walk.length === 0 && this.written === this.nodeIds.length;
  }

  has(nodeId: string): boolean {
    return this.depthByNodeId.has(nodeId);
  }

  /** Index more of the subtree; true once all of it is. */
  step(read: GeometryReadView, deadline: number): boolean {
    let count = 0;
    // The walk `collectNodeOrder` makes, resumable.
    while (this.walk.length > 0) {
      if (++count % PREPARE_STEP_NODES === 0 && performance.now() >= deadline)
        return false;
      const { id, depth } = this.walk.pop()!;
      const node = this.seen.has(id) ? undefined : read.getNode(id);
      if (!node) continue;
      this.seen.add(id);
      this.depthByNodeId.set(id, depth);
      this.parentByNodeId.set(id, read.getParentId(id) ?? null);
      this.nodeIds.push(id);
      if (node.components.instance) this.instances.add(id);
      const childIds = read.getChildIds(id);
      this.childIdsByNodeId.set(id, childIds);
      for (let index = childIds.length - 1; index >= 0; index -= 1)
        this.walk.push({ id: childIds[index]!, depth: depth + 1 });
    }
    // Edges in document order: chunks append to a record exactly as one pass.
    // At least one chunk per step, so a spent budget still makes progress.
    let wrote = false;
    while (this.written < this.nodeIds.length) {
      if (wrote && performance.now() >= deadline) return false;
      wrote = true;
      const chunk = this.nodeIds.slice(
        this.written,
        this.written + PREPARE_STEP_NODES,
      );
      this.outgoing.append((addEdge) =>
        writeGeometryEdges(read, chunk, this.signatures, addEdge),
      );
      this.written += chunk.length;
    }
    return true;
  }

  /** `nodeId` may have changed what its edges, or its parent's, were derived from. */
  touch(nodeId: string, parentId: string | null | undefined): void {
    if (this.has(nodeId)) {
      this.touched.add(nodeId);
      const before = this.parentByNodeId.get(nodeId);
      if (before) this.touched.add(before);
    }
    if (parentId && this.has(parentId)) this.touched.add(parentId);
  }

  /**
   * Whether every touched node, and every instance (whose effective root
   * reads its source), derives in `read` exactly what was indexed.
   */
  stands(read: GeometryReadView): boolean {
    if (!this.done || this.installed) return false;
    for (const id of this.touched) if (!this.nodeStands(read, id)) return false;
    for (const id of this.instances)
      if (!this.nodeStands(read, id)) return false;
    return true;
  }

  /** Move the records into `outgoing`; once, and only once indexed fully. */
  install(outgoing: PackedDependencyEdges): boolean {
    if (!this.done || this.installed) return false;
    this.installed = true;
    outgoing.adoptRecords(this.outgoing);
    return true;
  }

  private nodeStands(read: GeometryReadView, id: string): boolean {
    const node = read.getNode(id);
    if (!node) return false;
    if ((read.getParentId(id) ?? null) !== this.parentByNodeId.get(id))
      return false;
    if (geometryEdgeSignature(node) !== this.signatures.get(id)) return false;
    const before = this.childIdsByNodeId.get(id)!;
    const now = read.getChildIds(id);
    if (now === before) return true;
    if (now.length !== before.length) return false;
    for (let index = 0; index < now.length; index += 1)
      if (now[index] !== before[index]) return false;
    return true;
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
  const {
    nodeIds,
    depthByNodeId,
    documentOrderByNodeId,
    outgoing,
    signatures,
  } = collectGeometryDependencies(read, rootIds);
  const { tasks, bottomUpRank, topDownRank } = orderedTasks(
    nodeIds,
    depthByNodeId,
  );
  // A full solve consumes tasks directly. Capture topology immediately, and pay
  // for adjacency ordering only if a planner (or inspector) actually reads it.
  outgoing.deferOrderByTask((id, quantity) => {
    const offset = bottomUpOffset.get(quantity);
    return offset !== undefined
      ? bottomUpRank.get(id)! + offset
      : topDownRank.get(id)! + topDownOffset.get(quantity)!;
  }, compareCodeUnits);
  return {
    tasks,
    get edges() {
      return tasks.flatMap((task) => outgoing.get(taskKey(task)) ?? []);
    },
    outgoing,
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
  let parent: string | null = null;
  forEachOutgoingEdge(
    index,
    { nodeId, quantity: 'reservation-inline' },
    (edge) => {
      if (
        parent === null &&
        edge.reason === 'container-allocation' &&
        edge.to.quantity === 'allocated-inline'
      )
        parent = edge.to.nodeId;
    },
  );
  return parent;
}

export function planGeometryWorklist(
  graph: GeometryDependencyIndex,
  invalidations: readonly GeometryInvalidationFact[],
  compareCodeUnits: (left: string, right: string) => number,
  /**
   * Whether the closure follows this edge. Omitted, every edge is followed:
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
    forEachOutgoingEdge(graph, pending[index]!, (edge) => {
      const key = taskKey(edge.to);
      if (queued.has(key)) return;
      if (follows !== undefined && !follows(edge)) return;
      const to = { nodeId: edge.to.nodeId, quantity: edge.to.quantity };
      queued.set(key, to);
      pending.push(to);
    });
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
