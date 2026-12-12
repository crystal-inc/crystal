import { createCacheScope } from '@repo/shared';
import type { Bounds, Point } from '@repo/engine/geometry';
import type { TransformComponent } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import type {
  GesturePresence,
  NodeComponentOverride,
} from './PresenceProvider';

export interface RootTranslationMember {
  readonly id: string;
  readonly transform: TransformComponent;
  readonly start: Point;
  readonly round: boolean;
}

interface AxisGroup {
  readonly round: boolean;
  readonly extent: number;
  min: number;
  max: number;
}

export interface PreparedTranslationTransport {
  /** One immutable operation's membership, never a per-frame copy. */
  readonly membership: readonly string[];
  readonly tx: number;
  readonly ty: number;
}

interface TransportProvenance {
  readonly owner: PreparedRootTranslation;
  readonly transport: PreparedTranslationTransport;
}

// Frames hold their immutable intent. Weak provenance cannot retain old frames;
// a copied map loses the capability, and a disposed plan cannot certify it.
const transports = new WeakMap<
  ReadonlyMap<string, NodeComponentOverride>,
  TransportProvenance
>();

export function getPreparedTranslationTransport(
  graph: SceneGraphLike,
  presence: GesturePresence,
): PreparedTranslationTransport | null {
  if (presence.kind !== 'drag') return null;
  const proof = transports.get(presence.overrides);
  return proof?.owner.isCurrent(graph) &&
    proof.transport.membership === presence.nodeIds
    ? proof.transport
    : null;
}

/** Immutable map view: an operation owns its starting positions once, and each
 * frame owns only its target/delta. Asking for a node computes its full value;
 * merely publishing a frame does not materialize every node's transform.
 */
class RootTranslationOverrides implements ReadonlyMap<
  string,
  NodeComponentOverride
> {
  readonly [Symbol.toStringTag] = 'RootTranslationOverrides';

  private readonly members: ReadonlyMap<string, RootTranslationMember>;
  private readonly primaryId: string;
  private readonly target: Point;
  private readonly dx: number;
  private readonly dy: number;

  constructor(
    members: ReadonlyMap<string, RootTranslationMember>,
    primaryId: string,
    target: Point,
    dx: number,
    dy: number,
  ) {
    this.members = members;
    this.primaryId = primaryId;
    this.target = target;
    this.dx = dx;
    this.dy = dy;
  }

  get size(): number {
    return this.members.size;
  }

  has(id: string): boolean {
    return this.members.has(id);
  }

  get(id: string): NodeComponentOverride | undefined {
    const member = this.members.get(id);
    if (!member) return undefined;
    let x = id === this.primaryId ? this.target.x : member.start.x + this.dx;
    let y = id === this.primaryId ? this.target.y : member.start.y + this.dy;
    if (member.round) {
      x = Math.round(x);
      y = Math.round(y);
    }
    return { transform: { ...member.transform, x, y } };
  }

  keys(): MapIterator<string> {
    return this.members.keys();
  }

  *values(): MapIterator<NodeComponentOverride> {
    for (const id of this.members.keys()) yield this.get(id)!;
  }

  *entries(): MapIterator<[string, NodeComponentOverride]> {
    for (const id of this.members.keys()) yield [id, this.get(id)!];
  }

  [Symbol.iterator](): MapIterator<[string, NodeComponentOverride]> {
    return this.entries();
  }

  forEach(
    callback: (
      value: NodeComponentOverride,
      key: string,
      map: ReadonlyMap<string, NodeComponentOverride>,
    ) => void,
    thisArg?: unknown,
  ): void {
    for (const id of this.members.keys())
      callback.call(thisArg, this.get(id)!, id, this);
  }
}

const negativeZero = Symbol('negative zero extent');
const arithmeticBound = Number.MAX_VALUE / 16;

/** Axis-separable placement under the page root. For equal extent and rounding
 * expressions, IEEE addition and Math.round are monotone: the two starting
 * extrema witness the complete group's bounds at every target. Primary target
 * arithmetic remains separate. Distinct widths/heights stay distinct; nothing
 * assumes equal boxes, replaces their geometry, or uses a selection-size switch.
 */
export class PreparedRootTranslation {
  // Owner: this unchanged operation. Validity: graph identity/version and plan
  // lifetime. Capacity: at most two axis groups per selected member. Frames own
  // immutable intent data, not this cache, so retained snapshots survive teardown.
  private readonly scope = createCacheScope();
  private readonly compiled = this.scope.slot<{
    readonly x: readonly AxisGroup[];
    readonly y: readonly AxisGroup[];
    readonly magnitude: number;
    readonly rounded: boolean;
    readonly transportEligible: boolean;
    /** Every member rounds from a whole-pixel start, so all share round(d). */
    readonly transportRounds: boolean;
  } | null>(null);
  private readonly members: ReadonlyMap<string, RootTranslationMember>;
  private readonly primary: RootTranslationMember;
  private readonly primaryStart: Point;

  private readonly primaryId: string;
  private readonly nodeIds: readonly string[];
  // Owner: this plan; one graph identity until disposal revokes provenance.
  // Retained frame values own only immutable member data after that boundary.
  private readonly sourceGraph = this.scope.slot<SceneGraphLike | null>(null);
  private readonly sourceVersion: number;

  constructor(
    members: readonly RootTranslationMember[],
    primaryId: string,
    primaryStart: Point,
    nodeIds: readonly string[],
    sourceGraph: SceneGraphLike,
    sourceVersion: number,
  ) {
    this.primaryId = primaryId;
    this.nodeIds = nodeIds;
    this.sourceGraph.current = sourceGraph;
    this.sourceVersion = sourceVersion;
    this.members = new Map(members.map((member) => [member.id, member]));
    this.primary = this.members.get(primaryId)!;
    this.primaryStart = { ...primaryStart };
    const compile = (axis: 'x' | 'y'): readonly AxisGroup[] => {
      const groups = [
        new Map<number | symbol, AxisGroup>(),
        new Map<number | symbol, AxisGroup>(),
      ];
      for (const member of members) {
        if (member.id === primaryId) continue;
        const extent = member.transform[axis === 'x' ? 'width' : 'height'];
        const key = Object.is(extent, -0) ? negativeZero : extent;
        const map = groups[member.round ? 1 : 0]!;
        const start = member.start[axis];
        const previous = map.get(key);
        if (previous) {
          previous.min = Math.min(previous.min, start);
          previous.max = Math.max(previous.max, start);
        } else
          map.set(key, { round: member.round, extent, min: start, max: start });
      }
      return [...groups[0]!.values(), ...groups[1]!.values()];
    };
    // One scalar transport needs one delta for every member: either none
    // rounds (all move by d), or all round from whole-pixel starts, where
    // round(start + d) = start + round(d).
    let magnitude = 0,
      rounded = false,
      exact = 0,
      wholeRounding = 0,
      placedAtStart = true;
    for (const member of members) {
      magnitude = Math.max(
        magnitude,
        Math.abs(member.start.x),
        Math.abs(member.start.y),
      );
      rounded ||= member.round;
      if (!member.round) exact++;
      else if (
        Number.isInteger(member.start.x) &&
        Number.isInteger(member.start.y)
      )
        wholeRounding++;
      placedAtStart &&=
        Object.is(member.start.x, member.transform.x) &&
        Object.is(member.start.y, member.transform.y);
    }
    const transportRounds = wholeRounding === members.length;
    this.compiled.current = {
      x: compile('x'),
      y: compile('y'),
      magnitude,
      rounded,
      transportEligible:
        placedAtStart && (exact === members.length || transportRounds),
      transportRounds,
    };
  }

  isCurrent(graph: SceneGraphLike): boolean {
    return (
      !this.scope.disposed &&
      graph === this.sourceGraph.current &&
      graph.getVersion() === this.sourceVersion
    );
  }

  dispose(): void {
    this.scope.dispose();
  }

  project(target: Point): {
    readonly overrides: ReadonlyMap<string, NodeComponentOverride>;
    readonly bounds: Bounds;
    readonly error: number;
  } | null {
    const compiled = this.compiled.current;
    if (!compiled) return null;
    const dx = target.x - this.primaryStart.x,
      dy = target.y - this.primaryStart.y;
    const scale = compiled.magnitude + Math.max(Math.abs(dx), Math.abs(dy)) + 1;
    if (
      ![dx, dy, target.x, target.y, scale].every(Number.isFinite) ||
      scale >= arithmeticBound
    )
      return null;
    // Conservative forward-error bound for addition then subtraction. This
    // certifies the f32 ABI only if both ends round to the SAME host value.
    // Close to a float boundary the ordinary bridge still resolves each node.
    const arithmeticError = Number.EPSILON * scale * 4;
    const error = arithmeticError + (compiled.rounded ? 0.5 : 0);
    if (error > 1) return null;
    const overrides = new RootTranslationOverrides(
      this.members,
      this.primaryId,
      { ...target },
      dx,
      dy,
    );
    const axis = (key: 'x' | 'y', delta: number): [number, number] => {
      const primary = this.primary.round
        ? Math.round(target[key])
        : target[key];
      const end =
        primary + this.primary.transform[key === 'x' ? 'width' : 'height'];
      let min = Math.min(primary, end),
        max = Math.max(primary, end);
      for (const group of compiled[key]) {
        let startMin = group.min + delta,
          startMax = group.max + delta;
        if (group.round) {
          startMin = Math.round(startMin);
          startMax = Math.round(startMax);
        }
        min = Math.min(min, startMin, startMin + group.extent);
        max = Math.max(max, startMax, startMax + group.extent);
      }
      return [min, max];
    };
    const [minX, maxX] = axis('x', dx),
      [minY, maxY] = axis('y', dy);
    const sameHostValue = (delta: number): boolean =>
      !Object.is(delta, -0) &&
      (delta === 0 ||
        Math.fround(delta - arithmeticError) ===
          Math.fround(delta + arithmeticError));
    // Rounding members all move by round(d), unless d sits so close to a
    // half pixel that the addition could round some of them the other way.
    const roundedDelta = (delta: number): number | null =>
      Math.abs(delta - Math.floor(delta) - 0.5) > arithmeticError
        ? Math.round(delta)
        : null;
    const tx = compiled.transportRounds ? roundedDelta(dx) : dx,
      ty = compiled.transportRounds ? roundedDelta(dy) : dy;
    if (
      compiled.transportEligible &&
      tx !== null &&
      ty !== null &&
      sameHostValue(tx) &&
      sameHostValue(ty)
    ) {
      transports.set(overrides, {
        owner: this,
        transport: {
          membership: this.nodeIds,
          tx: Math.fround(tx),
          ty: Math.fround(ty),
        },
      });
    }
    return {
      overrides,
      bounds: { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
      error,
    };
  }
}
