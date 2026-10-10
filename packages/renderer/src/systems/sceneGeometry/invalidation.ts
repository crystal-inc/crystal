import type { NodeComponents } from '@repo/engine/nodes';
import { SceneGraph, type SceneGraphLike } from '@repo/engine/scene';
import type { DirtyFlags } from '../../types';
import { ALL_SENTINEL } from '../../core/DirtyTracker';
import {
  GEOMETRY_QUANTITIES,
  isBottomUpGeometryQuantity,
  type GeometryInvalidationFact,
  type GeometryQuantityRef,
} from './dependencyGraph';

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** The quantities a text-content edit re-opens. */
const TEXT_CONTENT_QUANTITIES = [
  'intrinsic-inline',
  'intrinsic-block',
  'baseline',
] as const satisfies readonly GeometryQuantityRef['quantity'][];

/** Re-open text sizing for nodes still owed a measurement, as a text edit would. */
export function textContentInvalidations(
  nodeIds: readonly string[],
): readonly GeometryInvalidationFact[] {
  return nodeIds.flatMap((nodeId) =>
    TEXT_CONTENT_QUANTITIES.map((quantity) => ({
      nodeId,
      quantity,
      reason: 'text-content' as const,
    })),
  );
}

interface DirtyComponentGeometryInvalidation {
  readonly bit: number;
  readonly quantities: readonly GeometryQuantityRef['quantity'][];
  readonly reason: GeometryInvalidationFact['reason'];
}

const INTRINSIC_RESERVATION_QUANTITIES = [
  'intrinsic-inline',
  'intrinsic-block',
  'reservation-inline',
  'reservation-block',
] as const satisfies readonly GeometryQuantityRef['quantity'][];

/** Finite semantic policies: aliases share a bit, while different reasons
 * remain distinct even when they reopen the same quantities. */
const GEOMETRY_INVALIDATION_POLICIES = [
  { bit: 1, quantities: TEXT_CONTENT_QUANTITIES, reason: 'text-content' },
  {
    bit: 2,
    quantities: [
      'intrinsic-inline',
      'intrinsic-block',
      'allocated-inline',
      'allocated-block',
      'final-transform',
    ],
    reason: 'layout-config',
  },
  {
    bit: 4,
    quantities: [...INTRINSIC_RESERVATION_QUANTITIES, 'final-transform'],
    reason: 'child-size',
  },
  {
    bit: 8,
    quantities: ['reservation-inline', 'reservation-block', 'final-transform'],
    reason: 'participation',
  },
  { bit: 16, quantities: INTRINSIC_RESERVATION_QUANTITIES, reason: 'stroke' },
  {
    bit: 32,
    quantities: INTRINSIC_RESERVATION_QUANTITIES,
    reason: 'child-size',
  },
  { bit: 64, quantities: GEOMETRY_QUANTITIES, reason: 'node-change' },
] as const satisfies readonly DirtyComponentGeometryInvalidation[];

const NODE_CHANGE_GEOMETRY_BIT = GEOMETRY_INVALIDATION_POLICIES[6].bit;

/** Share this policy between the exact facts and compact scene membership. */
const DIRTY_COMPONENT_GEOMETRY: Partial<
  Record<keyof NodeComponents, DirtyComponentGeometryInvalidation>
> = {
  text: GEOMETRY_INVALIDATION_POLICIES[0],
  children: GEOMETRY_INVALIDATION_POLICIES[1],
  transform: GEOMETRY_INVALIDATION_POLICIES[2],
  layoutChild: GEOMETRY_INVALIDATION_POLICIES[3],
  constraints: GEOMETRY_INVALIDATION_POLICIES[3],
  appearance: GEOMETRY_INVALIDATION_POLICIES[3],
  strokes: GEOMETRY_INVALIDATION_POLICIES[4],
  points: GEOMETRY_INVALIDATION_POLICIES[5],
  path: GEOMETRY_INVALIDATION_POLICIES[5],
  radialShape: GEOMETRY_INVALIDATION_POLICIES[5],
  image: GEOMETRY_INVALIDATION_POLICIES[5],
};

function dirtyComponentGeometryInvalidation(
  graph: SceneGraphLike,
  dirty: DirtyFlags,
  nodeId: string,
  component: keyof NodeComponents,
  touched: ReadonlySet<keyof NodeComponents>,
  allowTranslation: boolean,
): DirtyComponentGeometryInvalidation | undefined {
  if (
    component === 'transform' &&
    allowTranslation &&
    graph.hasCompleteShadowProjection?.() !== false &&
    touched.size === 1 &&
    dirty.transformPositionOnly?.get(nodeId) === true &&
    graph.getNode(nodeId)?.parentId == null
  ) {
    // Moving a settled root changes world placement, not the local quantities
    // derived by these stages. Its descendants retain their local boxes.
    return undefined;
  }
  return Object.hasOwn(DIRTY_COMPONENT_GEOMETRY, component)
    ? DIRTY_COMPONENT_GEOMETRY[component]
    : undefined;
}

interface WholeScopeGeometrySeedData {
  readonly revision: number;
  readonly rows: ReadonlyMap<string, number>;
}

/** An owned call-local input, not remembered geometry. A bottom-up fact on
 * every live node proves the same collapsed frontier as the exact quantities.
 * Private-field provenance rejects substituted objects and Proxy wrappers. */
export class WholeScopeGeometryInvalidations {
  readonly #data: WholeScopeGeometrySeedData;

  private constructor(data: WholeScopeGeometrySeedData) {
    this.#data = data;
  }

  static read(
    seed: WholeScopeGeometryInvalidations | undefined,
  ): WholeScopeGeometrySeedData | undefined {
    return seed !== undefined &&
      seed !== null &&
      typeof seed === 'object' &&
      #data in seed
      ? seed.#data
      : undefined;
  }

  resolve(): readonly GeometryInvalidationFact[] {
    return expandGeometryInvalidationRows(this.#data.rows);
  }

  static prepare(
    graph: SceneGraphLike,
    dirty: DirtyFlags | undefined,
    allowTranslation: boolean,
  ): WholeScopeGeometryInvalidations | undefined {
    const before = SceneGraph.readNativeRevision(graph);
    if (
      before?.complete !== true ||
      !dirty ||
      dirty.nodes.size === 0 ||
      dirty.nodes.has(ALL_SENTINEL)
    )
      return undefined;
    const rows = new Map<string, number>();
    for (const nodeId of dirty.nodes) {
      if (!graph.getNode(nodeId)) return undefined;
      const touched = dirty.nodeTouches.get(nodeId);
      if (!touched || touched.size === 0) {
        rows.set(nodeId, NODE_CHANGE_GEOMETRY_BIT);
        continue;
      }
      let mask = 0;
      let seeded = false;
      for (const component of touched) {
        const policy = dirtyComponentGeometryInvalidation(
          graph,
          dirty,
          nodeId,
          component,
          touched,
          allowTranslation,
        );
        if (policy) mask |= policy.bit;
        if (policy?.quantities.some(isBottomUpGeometryQuantity)) {
          seeded = true;
        }
      }
      if (!seeded) return undefined;
      rows.set(nodeId, mask);
    }
    if (dirty.nodes.size !== graph.getAllNodes().size) return undefined;
    const after = SceneGraph.readNativeRevision(graph);
    if (after?.complete !== true || after.version !== before.version)
      return undefined;
    return new WholeScopeGeometryInvalidations({
      revision: before.version,
      rows,
    });
  }
}

/** Unknown readers, omitted nodes, and geometry-neutral touches decline to the
 * exact facts. The capsule is consumed within the same synchronous projection;
 * its resolver preserves original quantities/reasons for cycle diagnostics. */
export function prepareWholeScopeGeometryInvalidations(
  graph: SceneGraphLike,
  dirty: DirtyFlags | undefined,
  allowTranslation = false,
): WholeScopeGeometryInvalidations | undefined {
  return WholeScopeGeometryInvalidations.prepare(
    graph,
    dirty,
    allowTranslation,
  );
}

/** Translate renderer dirtiness into the first quantity frontier. */
export function geometryInvalidationsForDirty(
  graph: SceneGraphLike,
  dirty: DirtyFlags | undefined,
  allowTranslation = false,
): readonly GeometryInvalidationFact[] | undefined {
  if (!dirty || dirty.nodes.has(ALL_SENTINEL)) return undefined;
  if (dirty.nodes.size === 0) return undefined;
  const rows = new Map<string, number>();
  for (const nodeId of dirty.nodes) {
    if (!graph.getNode(nodeId)) return undefined;
    const touched = dirty.nodeTouches.get(nodeId);
    if (!touched || touched.size === 0) {
      rows.set(nodeId, NODE_CHANGE_GEOMETRY_BIT);
      continue;
    }
    let mask = 0;
    for (const component of touched) {
      const policy = dirtyComponentGeometryInvalidation(
        graph,
        dirty,
        nodeId,
        component,
        touched,
        allowTranslation,
      );
      if (policy) mask |= policy.bit;
    }
    if (mask !== 0) rows.set(nodeId, mask);
  }
  return expandGeometryInvalidationRows(rows);
}

/** Expand only when quantity planning/diagnostics needs the precise snapshot. */
function expandGeometryInvalidationRows(
  rows: ReadonlyMap<string, number>,
): readonly GeometryInvalidationFact[] {
  return [...rows.keys()].sort(compareCodeUnits).flatMap((nodeId) => {
    const mask = rows.get(nodeId)!;
    const facts: GeometryInvalidationFact[] = [];
    const seen = new Set<string>();
    for (const { bit, quantities, reason } of GEOMETRY_INVALIDATION_POLICIES) {
      if ((mask & bit) === 0) continue;
      for (const quantity of quantities) {
        const key = `${quantity}\u0000${reason}`;
        if (seen.has(key)) continue;
        seen.add(key);
        facts.push({ nodeId, quantity, reason });
      }
    }
    return facts.sort(
      (left, right) =>
        compareCodeUnits(left.quantity, right.quantity) ||
        compareCodeUnits(left.reason, right.reason),
    );
  });
}
