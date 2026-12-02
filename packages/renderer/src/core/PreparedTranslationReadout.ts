import { createCacheScope } from '@repo/shared';
import {
  IDENTITY_AFFINE,
  WorldTransformCache,
  invertAffine,
  getNodeAuthoredPosition,
  type Affine2D,
  type Point,
} from '@repo/engine/geometry';
import { getGeometryConfig, type BaseNode } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import {
  createEffectiveTransformFrame,
  decodeDragWorldPosition,
  resolveEffectiveWorldAffine,
} from './effectiveTransform';
import type {
  GesturePresence,
  NodeComponentOverride,
} from './PresenceProvider';

export type PositionValue = number | 'mixed' | undefined;
export interface AuthoredPositionReadout {
  readonly x: PositionValue;
  readonly y: PositionValue;
}
export interface TranslationReadoutMember {
  readonly node: BaseNode;
  readonly start: Point;
  readonly normalize: boolean;
}
interface PositionReader {
  read(overrides: ReadonlyMap<string, NodeComponentOverride>): Point | null;
}
interface PositionGroups {
  readonly x: readonly PositionReader[];
  readonly y: readonly PositionReader[];
}
interface Trie {
  readonly branches: Map<unknown, Trie>;
  representative?: PositionReader;
}
const negativeZero = Symbol('negative zero');
// A proof bound for independent root axes, not an authored coordinate limit.
// Outside it we keep coupled expressions / the ordinary frame decoder.
const independentAxisBound = Number.MAX_VALUE / 16;
const withinAxisBound = (value: number) =>
  Number.isFinite(value) && Math.abs(value) <= independentAxisBound;

/** Weak frame provenance: only the prepared producer registers its immutable map.
 * Copying/altering a frame loses the capability; a bounded rigid-translation
 * error certificate alone says nothing about equality of authored positions.
 */
const frames = new WeakMap<
  ReadonlyMap<string, NodeComponentOverride>,
  PreparedTranslationReadout
>();

interface TranslationPositionReader {
  read(
    nodes: readonly BaseNode[],
    presence: GesturePresence,
  ): AuthoredPositionReadout | null;
}

export function getPreparedTranslationReadout(
  graph: SceneGraphLike | null,
  presence: GesturePresence | null,
): TranslationPositionReader | null {
  if (!graph || presence?.kind !== 'drag') return null;
  const readout = frames.get(presence.overrides);
  return readout?.isCurrent(graph) ? readout : null;
}

/** Compiled expressions belong to one unchanged translation plan. Capacity:
 * one selection query, bounded by that selection; cleared when the plan ends.
 * Equal expressions share one representative. Distinct expressions still use
 * exact Object.is reduction, with early termination once an axis is Mixed.
 */
export class PreparedTranslationReadout {
  private readonly scope = createCacheScope();
  private readonly query = this.scope.slot<{
    readonly nodes: readonly BaseNode[];
    readonly groups: PositionGroups | null;
  } | null>(null);
  private readonly members = this.scope.map<string, TranslationReadoutMember>();

  private readonly source = this.scope.slot<{
    readonly graph: SceneGraphLike;
    readonly version: number;
  } | null>(null);
  private readonly primaryId: string;
  private readonly independentRootAxes: boolean;

  constructor(
    graph: SceneGraphLike,
    version: number,
    primaryId: string,
    members: readonly TranslationReadoutMember[],
  ) {
    this.source.current = { graph, version };
    this.primaryId = primaryId;
    let independent = true;
    for (const member of members) {
      this.members.set(member.node.id, member);
      const { width, height } = member.node.components.transform;
      independent &&= [member.start.x, member.start.y, width, height].every(
        withinAxisBound,
      );
    }
    this.independentRootAxes = independent;
  }

  isCurrent(graph: SceneGraphLike): boolean {
    const source = this.source.current;
    return (
      !!source &&
      !this.scope.disposed &&
      graph === source.graph &&
      graph.getVersion() === source.version
    );
  }

  /** The graph moved on without touching a member or its ancestry. */
  rebase(version: number): void {
    const source = this.source.current;
    if (source) this.source.current = { graph: source.graph, version };
  }

  register(
    overrides: ReadonlyMap<string, NodeComponentOverride>,
    primaryTarget: Point,
  ): void {
    if (
      !this.scope.disposed &&
      withinAxisBound(primaryTarget.x) &&
      withinAxisBound(primaryTarget.y)
    )
      frames.set(overrides, this);
  }

  dispose(): void {
    this.scope.dispose();
  }

  read(
    nodes: readonly BaseNode[],
    presence: GesturePresence,
  ): AuthoredPositionReadout | null {
    const source = this.source.current;
    if (
      !source ||
      !this.isCurrent(source.graph) ||
      frames.get(presence.overrides) !== this
    )
      return null;
    if (this.query.current?.nodes !== nodes) {
      this.query.current = { nodes, groups: this.compile(nodes) };
    }
    const groups = this.query.current.groups;
    if (!groups) return null;
    const axis = (key: 'x' | 'y'): PositionValue | null => {
      let value: PositionValue;
      let first = true;
      for (const reader of groups[key]) {
        const point = reader.read(presence.overrides);
        if (!point) return null;
        const next = point[key];
        if (!first && !Object.is(value, next)) return 'mixed';
        value = next;
        first = false;
      }
      return value;
    };
    const x = axis('x'),
      y = axis('y');
    return x === null || y === null ? null : { x, y };
  }

  private compile(nodes: readonly BaseNode[]): PositionGroups | null {
    const graph = this.source.current?.graph;
    if (!graph) return null;
    // A selected descendant or virtual target is not a member expression. Its
    // effective parent may move; leave that query to the ordinary decoder.
    const safeAncestors = new Set<string>();
    for (const node of nodes) {
      if (this.members.get(node.id)?.node !== node) return null;
      let parent = node.parentId;
      const seen = new Set<string>();
      const lineage: string[] = [];
      while (parent && !safeAncestors.has(parent)) {
        if (this.members.has(parent) || seen.has(parent)) return null;
        seen.add(parent);
        lineage.push(parent);
        parent = graph.getNode(parent)?.parentId ?? null;
      }
      for (const ancestor of lineage) safeAncestors.add(ancestor);
    }
    const roots = {
      x: { branches: new Map() } as Trie,
      y: { branches: new Map() } as Trie,
    };
    const groups = { x: [] as PositionReader[], y: [] as PositionReader[] };
    const inverses = new Map<string | null, Affine2D>();
    const world = new WorldTransformCache();
    const frame = createEffectiveTransformFrame(null);
    const intern = (
      axis: 'x' | 'y',
      fields: readonly unknown[],
      reader: PositionReader,
    ) => {
      let trie = roots[axis];
      for (const field of fields) {
        const key =
          typeof field === 'number' && Object.is(field, -0)
            ? negativeZero
            : field;
        let next = trie.branches.get(key);
        if (!next) {
          next = { branches: new Map() };
          trie.branches.set(key, next);
        }
        trie = next;
      }
      if (!trie.representative) {
        trie.representative = reader;
        groups[axis].push(reader);
      }
    };
    try {
      for (const node of nodes) {
        const member = this.members.get(node.id)!;
        const t = node.components.transform;
        const polyline =
          getGeometryConfig(node).primitive === 'polyline' &&
          Boolean(node.components.points);
        let inverse = inverses.get(node.parentId);
        if (!inverse) {
          inverse = invertAffine(
            node.parentId
              ? resolveEffectiveWorldAffine(graph, world, node.parentId, frame)
              : IDENTITY_AFFINE,
          );
          inverses.set(node.parentId, inverse);
        }
        const parentInverse = inverse;
        const reader: PositionReader = {
          read: (overrides) => {
            const override = overrides.get(node.id)!.transform!;
            // Preserve the decoder's centre round trip and floating-point order.
            const position = decodeDragWorldPosition(parentInverse, t, {
              x: override.x!,
              y: override.y!,
            });
            if (!position) return null;
            const { x, y } = position;
            return polyline
              ? getNodeAuthoredPosition({
                  ...node,
                  components: { ...node.components, transform: { ...t, x, y } },
                })
              : { x, y };
          },
        };
        const role = node.id === this.primaryId ? 'target' : 'start + delta';
        for (const axis of ['x', 'y'] as const) {
          // Root boxes have independent axes. Affine parents and polylines
          // couple axes: their complete expression must agree before grouping.
          const fields =
            this.independentRootAxes && node.parentId === null && !polyline
              ? [
                  role,
                  node.type,
                  member.normalize,
                  t[axis === 'x' ? 'width' : 'height'],
                  member.start[axis],
                ]
              : [
                  role,
                  node.type,
                  node.parentId,
                  member.normalize,
                  member.start.x,
                  member.start.y,
                  t.width,
                  t.height,
                  ...(polyline
                    ? [
                        t.rotation,
                        t.skew,
                        t.flipHorizontal,
                        node.components.points!.points.length,
                        ...node.components.points!.points.flat(),
                      ]
                    : []),
                ];
          // Non-finite expressions cannot establish an equality proof.
          if (
            fields.some(
              (field) => typeof field === 'number' && !Number.isFinite(field),
            )
          ) {
            fields.push(node.id);
          }
          intern(axis, fields, reader);
        }
      }
      return groups;
    } catch {
      // Singular parent transforms retain the canonical decoder's behavior.
      return null;
    } finally {
      world.dispose();
    }
  }
}
