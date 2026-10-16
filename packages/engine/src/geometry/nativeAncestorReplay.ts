import type { CacheScope } from '@repo/shared';
import type { BaseNode } from '../nodes/types';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { readPublishedNativeRevision } from '../scene/SceneGraph';
import { isPublishedNodeSnapshot } from '../scene/nodeSnapshot';
import type { Affine2D } from './affine';

export interface AncestorVisit {
  readonly queryId: string;
  readonly node: BaseNode;
  readonly matrix: Affine2D;
}

export interface AncestorTape {
  readonly id: string;
  readonly matrix: Affine2D;
  readonly next: AncestorTape | undefined;
}

export const MAX_ANCESTOR_TAPE_ROWS = 4096;
// Short chains keep the scalar walk; certification costs more than their reads.
export const ANCESTOR_REPLAY_PREFIX = 8;

export function reusableAncestorVisit({
  node,
  queryId,
}: AncestorVisit): boolean {
  if (
    !isPublishedNodeSnapshot(node) ||
    node.id !== queryId ||
    (node.parentId !== null && typeof node.parentId !== 'string')
  )
    return false;
  const transform = node.components.transform;
  if (Object.getPrototypeOf(transform) !== Object.prototype) return false;
  for (const key of [
    'x',
    'y',
    'width',
    'height',
    'rotation',
    'skew',
    'flipHorizontal',
  ] as const) {
    const descriptor = Object.getOwnPropertyDescriptor(transform, key);
    if (!descriptor) {
      if (
        (key === 'skew' || key === 'flipHorizontal') &&
        !(key in Object.prototype)
      )
        continue;
      return false;
    }
    if (
      !('value' in descriptor) ||
      (key === 'flipHorizontal'
        ? typeof descriptor.value !== 'boolean'
        : typeof descriptor.value !== 'number')
    )
      return false;
  }
  return true;
}

/** One synchronous calculation owns linked local matrices, never world prefixes
 * or borrowed paints. Each row has one map key, so the ceiling bounds retained
 * links as well as keys. Switching graph/revision discards the whole cohort. */
export class NativeAncestorReplay {
  private readonly tapes;
  private readonly owner;

  constructor(scope: CacheScope) {
    this.tapes = scope.map<string, AncestorTape>();
    this.owner = scope.slot<
      { graph: SceneGraphLike; version: number } | undefined
    >(undefined);
  }

  admit(
    graph: SceneGraphLike,
    prefix: readonly AncestorVisit[],
  ): number | undefined {
    // Native default decoding omits optional zero/false fields. A late inherited
    // slot must retain fresh reads, even when the graph revision did not change.
    if ('skew' in Object.prototype || 'flipHorizontal' in Object.prototype)
      return undefined;
    const source = readPublishedNativeRevision(graph);
    if (!source?.complete || !prefix.every(reusableAncestorVisit))
      return undefined;
    const before = this.owner.current;
    if (before?.graph !== graph || before.version !== source.version) {
      this.tapes.clear();
      this.owner.current = { graph, version: source.version };
    }
    return source.version;
  }

  get(queryId: string): AncestorTape | undefined {
    return this.tapes.get(queryId);
  }

  publish(
    graph: SceneGraphLike,
    version: number,
    visits: readonly AncestorVisit[],
    tail: AncestorTape | undefined,
  ): void {
    const source = readPublishedNativeRevision(graph);
    if (
      !source?.complete ||
      source.version !== version ||
      this.owner.current?.graph !== graph ||
      this.owner.current.version !== version ||
      this.tapes.size + visits.length > MAX_ANCESTOR_TAPE_ROWS ||
      !visits.every(reusableAncestorVisit)
    )
      return;
    // Only a successfully completed acyclic walk publishes. Shared tails keep
    // storage linear in visited ancestors, without duplicating an array per leaf.
    for (let index = visits.length - 1; index >= 0; index--) {
      const visit = visits[index]!;
      tail = { id: visit.node.id, matrix: visit.matrix, next: tail };
      this.tapes.set(visit.queryId, tail);
    }
  }
}
