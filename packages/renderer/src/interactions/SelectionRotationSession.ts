import {
  affineBoxCenter,
  invertAffine,
  mapAffinePoint,
  type Affine2D,
  type AffineBox,
  type Point,
} from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { Scope } from '@repo/engine/selection';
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

export interface RotationScopePlacement {
  readonly scope: Scope;
  /** Pivot expressed in the scope parent's space. */
  readonly pivot: Point;
}

export interface RotationStart {
  readonly epoch: number;
  readonly placements: readonly RotationScopePlacement[];
  readonly anchorWorldPivot: Point;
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

export class SelectionRotationSession {
  private graph: SceneGraphLike | null = null;
  private membershipIds: readonly string[] = [];
  private epoch = 0;
  private continuation: Continuation | null = null;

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
    }
  }

  beginRotation(
    boxes: readonly SelectionScopeBox[],
    anchorIndex: number,
  ): RotationStart | null {
    if (
      this.graph === null ||
      boxes.length === 0 ||
      !Number.isInteger(anchorIndex) ||
      anchorIndex < 0 ||
      anchorIndex >= boxes.length ||
      boxes.some(({ box }) => !finiteBox(box))
    ) {
      return null;
    }

    const scopes = boxes.map(({ scope }) => scope);
    if (!scopesMatchMembership(scopes, this.membershipIds)) return null;
    const currentGeometry = geometryStamp(scopes);
    if (!currentGeometry) return null;

    let continuation = this.continuation;
    if (
      continuation &&
      !equalGeometry(continuation.expectedGeometry, currentGeometry)
    ) {
      this.continuation = null;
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
          if (!Number.isFinite(pivot.x) || !Number.isFinite(pivot.y)) return null;
          pivots.set(key, pivot);
        }
      } catch {
        return null;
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
      if (!pivot) return null;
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
      return null;
    }
    if (createdContinuation) this.continuation = continuation;
    return {
      epoch: continuation.epoch,
      placements,
      anchorWorldPivot,
    };
  }

  commitRotation(epoch: number, scopes: readonly Scope[]): void {
    if (!this.continuation || epoch !== this.continuation.epoch) return;
    if (!scopesMatchMembership(scopes, this.membershipIds)) return;
    if (
      !equalIds(
        scopeKeys(scopes),
        [...this.continuation.pivots.keys()].sort(compareIds),
      )
    ) {
      this.continuation = null;
      return;
    }
    const committedGeometry = geometryStamp(scopes);
    if (!committedGeometry) return;
    this.continuation.expectedGeometry = committedGeometry;
  }

  destroy(): void {
    this.graph = null;
    this.membershipIds = [];
    this.invalidateSelection();
  }

  private invalidateSelection(): void {
    this.epoch += 1;
    this.continuation = null;
  }
}
