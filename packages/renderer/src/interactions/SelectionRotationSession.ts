import {
  affineBoxCenter,
  invertAffine,
  mapAffinePoint,
  type Affine2D,
  type AffineBox,
  type Point,
} from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { TransformComponent } from '@repo/engine/nodes';
import { resolveScopes, type Scope } from '@repo/engine/selection';
import type { SelectionScopeBox } from '../rendering/helpers/selectionScopeBoxes';

type AffineTuple = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
];

type TransformTuple = readonly [
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
  rotation: number,
  skew: number,
  flipHorizontal: boolean,
];

interface ScopeGeometryStamp {
  readonly key: string;
  readonly parentWorld: AffineTuple;
  readonly members: readonly TransformTuple[];
}

type SelectionGeometryStamp = readonly ScopeGeometryStamp[];

const START_GEOMETRY: unique symbol = Symbol('rotation-start-geometry');
const EXPECTED_GEOMETRY: unique symbol = Symbol('rotation-expected-geometry');

export interface RotationScopePlacement {
  readonly scope: Scope;
  /** Pivot expressed in the scope parent's space. */
  readonly pivot: Point;
}

export interface RotationStart {
  readonly epoch: number;
  readonly placements: readonly RotationScopePlacement[];
  readonly anchorWorldPivot: Point;
  readonly commitToken: RotationCommitToken;
}

/** Opaque geometric snapshot captured by one rotate pointerdown. */
export interface RotationCommitToken {
  readonly epoch: number;
  readonly [START_GEOMETRY]: SelectionGeometryStamp;
}

/** Expected graph geometry after only this gesture's rotation patches land. */
export interface RotationCommitReceipt {
  readonly epoch: number;
  readonly [EXPECTED_GEOMETRY]: SelectionGeometryStamp;
}

interface Continuation {
  readonly epoch: number;
  readonly pivots: ReadonlyMap<string, Point>;
  expectedGeometry: SelectionGeometryStamp;
}

const compareIds = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0;

function sortedIds(ids: Iterable<string>): readonly string[] {
  return [...ids].sort(compareIds);
}

function equalIds(
  left: readonly string[],
  right: readonly string[],
): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function encodeId(id: string): string {
  return `${id.length}:${id}`;
}

function scopeKey(scope: Scope): string {
  const parent = scope.parentId === null
    ? 'n'
    : `p${encodeId(scope.parentId)}`;
  const members = sortedIds(scope.members.map(({ id }) => id));
  return `${parent}m${members.length}:${members.map(encodeId).join('')}`;
}

function scopeKeys(scopes: readonly Scope[]): readonly string[] {
  return scopes.map(scopeKey).sort(compareIds);
}

function affineTuple(affine: Affine2D): AffineTuple {
  return [affine.a, affine.b, affine.c, affine.d, affine.tx, affine.ty];
}

function isFiniteNumberTuple(values: readonly number[]): boolean {
  return values.every(Number.isFinite);
}

function isFiniteTransformTuple(tuple: TransformTuple): boolean {
  for (let index = 1; index <= 6; index += 1) {
    if (!Number.isFinite(tuple[index])) return false;
  }
  return true;
}

function geometryStamp(
  scopes: readonly Scope[],
): SelectionGeometryStamp | null {
  const stamps: ScopeGeometryStamp[] = [];
  const seenKeys = new Set<string>();

  for (const scope of scopes) {
    if (scope.members.length === 0) return null;
    const key = scopeKey(scope);
    if (seenKeys.has(key)) return null;
    seenKeys.add(key);

    const parentWorld = affineTuple(scope.parentWorld);
    if (!isFiniteNumberTuple(parentWorld)) return null;

    const members: TransformTuple[] = [];
    for (const member of scope.members) {
      const transform = member.transform;
      const tuple: TransformTuple = [
        member.id,
        transform.x,
        transform.y,
        transform.width,
        transform.height,
        transform.rotation,
        transform.skew ?? 0,
        transform.flipHorizontal ?? false,
      ];
      if (!isFiniteTransformTuple(tuple)) return null;
      members.push(tuple);
    }
    members.sort((left, right) => compareIds(left[0], right[0]));
    stamps.push({ key, parentWorld, members });
  }

  stamps.sort((left, right) => compareIds(left.key, right.key));
  return stamps;
}

function geometryAfterPatches(
  graph: SceneGraphLike,
  membershipIds: readonly string[],
  patches: ReadonlyMap<string, Partial<TransformComponent>>,
): SelectionGeometryStamp | null {
  // Re-project the selected hierarchy through the engine's canonical scope /
  // world-affine path. A selected ancestor's own patch changes the parentWorld
  // of a descendant scope even when none of that scope's local transforms do;
  // patching only the captured members would therefore reject our own write.
  // Object.create preserves the complete graph contract while this read-only
  // view replaces the one read primitive resolveScopes/nodeWorldAffine need.
  const projectedGraph = Object.assign(
    Object.create(graph) as SceneGraphLike,
    {
      getNode(id: string) {
        const node = graph.getNode(id);
        const patch = patches.get(id);
        if (!node || !patch) return node;
        return {
          ...node,
          components: {
            ...node.components,
            transform: { ...node.components.transform, ...patch },
          },
        };
      },
    },
  );
  return geometryStamp(resolveScopes(membershipIds, projectedGraph));
}

function equalNumberTuple(
  left: readonly number[],
  right: readonly number[],
): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function equalTransformTuple(
  left: TransformTuple,
  right: TransformTuple,
): boolean {
  if (left[0] !== right[0] || left[7] !== right[7]) return false;
  for (let index = 1; index <= 6; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function equalGeometry(
  left: SelectionGeometryStamp,
  right: SelectionGeometryStamp,
): boolean {
  if (left.length !== right.length) return false;
  for (let scopeIndex = 0; scopeIndex < left.length; scopeIndex += 1) {
    const leftScope = left[scopeIndex]!;
    const rightScope = right[scopeIndex]!;
    if (
      leftScope.key !== rightScope.key ||
      !equalNumberTuple(leftScope.parentWorld, rightScope.parentWorld) ||
      leftScope.members.length !== rightScope.members.length
    ) {
      return false;
    }
    for (
      let memberIndex = 0;
      memberIndex < leftScope.members.length;
      memberIndex += 1
    ) {
      if (
        !equalTransformTuple(
          leftScope.members[memberIndex]!,
          rightScope.members[memberIndex]!,
        )
      ) {
        return false;
      }
    }
  }
  return true;
}

function finiteBox(box: AffineBox): boolean {
  return isFiniteNumberTuple([
    box.x,
    box.y,
    box.width,
    box.height,
    box.rotation,
    box.skew,
  ]);
}

function scopesMatchMembership(
  scopes: readonly Scope[],
  membershipIds: readonly string[],
): boolean {
  const memberIds = scopes.flatMap((scope) =>
    scope.members.map((member) => member.id),
  );
  return new Set(memberIds).size === memberIds.length &&
    equalIds(sortedIds(memberIds), membershipIds);
}

function graphGeometryStamp(
  graph: SceneGraphLike,
  membershipIds: readonly string[],
): SelectionGeometryStamp | null {
  const scopes = resolveScopes(membershipIds, graph);
  if (!scopesMatchMembership(scopes, membershipIds)) return null;
  return geometryStamp(scopes);
}

export class SelectionRotationSession {
  private graph: SceneGraphLike | null = null;
  private membershipIds: readonly string[] = [];
  private epoch = 0;
  private continuation: Continuation | null = null;
  /** The one own-write result an in-flight commit notification may expose. */
  private pendingCommit: RotationCommitReceipt | null = null;

  observeSelection(
    graph: SceneGraphLike,
    selectedIds: ReadonlySet<string>,
  ): void {
    const nextMembershipIds = sortedIds(selectedIds);
    if (
      graph !== this.graph ||
      !equalIds(nextMembershipIds, this.membershipIds)
    ) {
      this.graph = graph;
      this.membershipIds = nextMembershipIds;
      this.invalidateSelection();
      return;
    }

    if (this.continuation) {
      const observedGeometry = graphGeometryStamp(graph, nextMembershipIds);
      const expectedGeometry = this.pendingCommit?.[EXPECTED_GEOMETRY] ??
        this.continuation.expectedGeometry;
      if (
        !observedGeometry ||
        !equalGeometry(expectedGeometry, observedGeometry)
      ) {
        this.invalidateSelection();
      }
    }
  }

  beginRotation(
    boxes: readonly SelectionScopeBox[],
    anchorIndex: number,
  ): RotationStart | null {
    if (this.pendingCommit) return this.rejectRotation();
    if (
      this.graph === null ||
      boxes.length === 0 ||
      !Number.isInteger(anchorIndex) ||
      anchorIndex < 0 ||
      anchorIndex >= boxes.length ||
      boxes.some(({ box }) => !finiteBox(box))
    ) {
      return this.rejectRotation();
    }

    const scopes = boxes.map(({ scope }) => scope);
    if (!scopesMatchMembership(scopes, this.membershipIds)) {
      return this.rejectRotation();
    }
    const currentGeometry = geometryStamp(scopes);
    if (!currentGeometry) return this.rejectRotation();

    let continuation = this.continuation;
    if (
      continuation &&
      !equalGeometry(continuation.expectedGeometry, currentGeometry)
    ) {
      this.invalidateSelection();
      continuation = null;
    }

    let createdContinuation = false;
    if (!continuation) {
      const pivots = new Map<string, Point>();
      try {
        for (const entry of boxes) {
          const key = scopeKey(entry.scope);
          const pivot = mapAffinePoint(
            invertAffine(entry.scope.parentWorld),
            affineBoxCenter(entry.box),
          );
          if (!Number.isFinite(pivot.x) || !Number.isFinite(pivot.y)) {
            return this.rejectRotation();
          }
          pivots.set(key, pivot);
        }
      } catch {
        return this.rejectRotation();
      }
      continuation = {
        epoch: this.epoch,
        pivots,
        expectedGeometry: currentGeometry,
      };
      createdContinuation = true;
    }

    const placements: RotationScopePlacement[] = [];
    for (const entry of boxes) {
      const pivot = continuation.pivots.get(scopeKey(entry.scope));
      if (!pivot) return this.rejectRotation();
      placements.push({ scope: entry.scope, pivot });
    }

    const anchor = placements[anchorIndex]!;
    const anchorWorldPivot = mapAffinePoint(
      anchor.scope.parentWorld,
      anchor.pivot,
    );
    if (
      !Number.isFinite(anchorWorldPivot.x) ||
      !Number.isFinite(anchorWorldPivot.y)
    ) {
      return this.rejectRotation();
    }
    if (createdContinuation) this.continuation = continuation;
    return {
      epoch: continuation.epoch,
      placements,
      anchorWorldPivot,
      commitToken: {
        epoch: continuation.epoch,
        [START_GEOMETRY]: currentGeometry,
      },
    };
  }

  prepareRotationCommit(
    token: RotationCommitToken,
    scopes: readonly Scope[],
    patches: ReadonlyMap<string, Partial<TransformComponent>>,
  ): RotationCommitReceipt | null {
    if (this.pendingCommit) return this.rejectRotation();
    const continuation = this.continuation;
    if (!continuation || token.epoch !== continuation.epoch) return null;
    if (!scopesMatchMembership(scopes, this.membershipIds)) {
      return this.rejectRotation();
    }
    const currentGeometry = geometryStamp(scopes);
    if (
      !currentGeometry ||
      !equalGeometry(token[START_GEOMETRY], currentGeometry) ||
      !equalGeometry(continuation.expectedGeometry, currentGeometry)
    ) {
      return this.rejectRotation();
    }
    if (!this.graph) return this.rejectRotation();
    const expectedGeometry = geometryAfterPatches(
      this.graph,
      this.membershipIds,
      patches,
    );
    if (!expectedGeometry) return this.rejectRotation();
    const receipt = {
      epoch: token.epoch,
      [EXPECTED_GEOMETRY]: expectedGeometry,
    };
    // Arm before TransformInteraction performs its first graph write. The
    // SceneGraph -> CanvasStateProvider notification is synchronous at the end
    // of that transaction, so observeSelection must already know the one exact
    // projected result that belongs to this rotation.
    this.pendingCommit = receipt;
    return receipt;
  }

  commitRotation(
    receipt: RotationCommitReceipt,
    scopes: readonly Scope[],
  ): void {
    if (!this.continuation || receipt.epoch !== this.continuation.epoch) return;
    if (this.pendingCommit !== receipt) {
      this.invalidateSelection();
      return;
    }
    if (!scopesMatchMembership(scopes, this.membershipIds)) {
      this.invalidateSelection();
      return;
    }
    if (
      !equalIds(
        scopeKeys(scopes),
        [...this.continuation.pivots.keys()].sort(compareIds),
      )
    ) {
      this.invalidateSelection();
      return;
    }
    const committedGeometry = geometryStamp(scopes);
    if (!committedGeometry) {
      this.invalidateSelection();
      return;
    }
    if (!equalGeometry(receipt[EXPECTED_GEOMETRY], committedGeometry)) {
      this.invalidateSelection();
      return;
    }
    this.continuation.expectedGeometry = committedGeometry;
    this.pendingCommit = null;
  }

  abortRotationCommit(receipt: RotationCommitReceipt): void {
    if (this.pendingCommit !== receipt) return;
    this.invalidateSelection();
  }

  destroy(): void {
    this.graph = null;
    this.membershipIds = [];
    this.invalidateSelection();
  }

  private invalidateSelection(): void {
    this.epoch += 1;
    this.continuation = null;
    this.pendingCommit = null;
  }

  private rejectRotation(): null {
    this.invalidateSelection();
    return null;
  }
}
