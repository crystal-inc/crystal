import { wrapSignedDegrees, type Point } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';

/** One copy and the layer it was made from. */
export interface DuplicatePair {
  readonly sourceId: string;
  readonly copyId: string;
}

interface DuplicateRecord {
  readonly pairs: readonly DuplicatePair[];
  /** The parent the copies were made in. */
  readonly parentId: string | null;
  /** Where the first original stood when the copies were made. */
  readonly sourceAt: Point;
  /** Where each copy landed, to tell whether it has been moved since. */
  readonly copiesAt: readonly Point[];
  /** The offset the copies were placed by; `null` when placed automatically. */
  readonly offset: Point | null;
  /** Each original's rotation and flip when the copies were made. */
  readonly sourcePoses: readonly Pose[];
}

/**
 * The last duplicate made on each page, for Cmd/Ctrl+D to repeat.
 *
 * Owner: this module, keyed weakly by the page's graph, so a page that closes
 * takes its record with it. It is editor session state, never document state:
 * it is not synced, not undone and not persisted. Written by every duplicate
 * the user makes (Cmd/Ctrl+D, an Alt-drag); one record per page, the newest
 * replacing the last.
 */
const lastDuplicate = new WeakMap<SceneGraphLike, DuplicateRecord>();

/** How a layer is turned: its rotation and whether it is mirrored. */
interface Pose {
  readonly rotation: number;
  readonly flipped: boolean;
}

const poseOf = (graph: SceneGraphLike, id: string): Pose | null => {
  const transform = graph.getNode(id)?.components.transform;
  return transform
    ? {
        rotation: transform.rotation,
        flipped: transform.flipHorizontal ?? false,
      }
    : null;
};

const at = (graph: SceneGraphLike, id: string): Point | null => {
  const node = graph.getNode(id);
  return node
    ? { x: node.components.transform.x, y: node.components.transform.y }
    : null;
};

/**
 * Record the duplicate just made on `graph`'s page, right after its copies
 * are written: the positions read now are the ones it was made at, so a later
 * move of the originals (anyone's) does not change what a repeat does.
 *
 * `offset` is how the copies were placed: a repeated offset, `null` when they
 * were placed automatically (beside, or in place), or left out when the
 * copies' own positions say (an Alt-drag, which carries its own offset).
 */
export function rememberDuplicate(
  graph: SceneGraphLike,
  pairs: readonly DuplicatePair[],
  offset?: Point | null,
): void {
  const [first] = pairs;
  const sourceAt = first ? at(graph, first.sourceId) : null;
  const copiesAt = pairs.map((pair) => at(graph, pair.copyId));
  if (!first || !sourceAt || copiesAt.some((point) => point === null)) {
    lastDuplicate.delete(graph);
    return;
  }
  const firstCopy = copiesAt[0]!;
  lastDuplicate.set(graph, {
    pairs,
    parentId: graph.getNode(first.copyId)!.parentId,
    sourceAt,
    copiesAt: copiesAt as Point[],
    sourcePoses: pairs.map(
      (pair) => poseOf(graph, pair.sourceId) ?? { rotation: 0, flipped: false },
    ),
    offset:
      offset === undefined
        ? { x: firstCopy.x - sourceAt.x, y: firstCopy.y - sourceAt.y }
        : offset,
  });
}

/**
 * How Cmd/Ctrl+D places a duplicate of the selection when the selection is
 * exactly the last duplicate's copies:
 *
 *  - copies moved since they were made (a drag, a nudge): the offset they now
 *    sit at from where their originals stood, repeated;
 *  - copies left where they landed: the way they were placed, again: the same
 *    offset, or, when placed automatically, automatically (a top-level frame's
 *    copy lands beside it, clear of whatever is there);
 *
 * `null`, and the record dropped, as soon as the selection is anything else,
 * so selecting unrelated layers starts afresh. A layer selected with one of
 * its ancestors is duplicated with that ancestor, so it does not count. Also
 * `null` when the copies have left the parent they were made in (an offset
 * across parents has no single space to repeat in).
 */
export function repeatDuplicatePlacement(
  graph: SceneGraphLike,
  selectedIds: ReadonlySet<string>,
): 'auto' | { readonly repeat: Point } | null {
  const record = lastDuplicate.get(graph);
  if (!record) return null;
  const roots = selectionRoots(graph, selectedIds);
  const { pairs } = record;
  if (
    pairs.length !== roots.size ||
    pairs.some((pair) => !roots.has(pair.copyId))
  ) {
    lastDuplicate.delete(graph);
    return null;
  }
  const now = pairs.map((pair) => at(graph, pair.copyId));
  if (
    now.some(
      (point, i) =>
        point === null ||
        graph.getNode(pairs[i]!.copyId)!.parentId !== record.parentId,
    )
  )
    return null;
  const moved = now.some(
    (point, i) =>
      point!.x !== record.copiesAt[i]!.x || point!.y !== record.copiesAt[i]!.y,
  );
  if (moved) {
    const first = now[0]!;
    return {
      repeat: {
        x: first.x - record.sourceAt.x,
        y: first.y - record.sourceAt.y,
      },
    };
  }
  return record.offset ? { repeat: record.offset } : 'auto';
}

/**
 * The turn each copy of the last duplicate has gained over its original,
 * keyed by the copy: duplicating the copies again turns each new copy by as
 * much. Empty when nothing turned. Read right after `repeatDuplicatePlacement`
 * answered a repeat, against the same selection.
 *
 * A copy mirrored since it was made has not been turned: a flip rewrites the
 * stored rotation too (`flipTransform`), so the difference is not a turn and
 * repeating it would turn the next copy rather than mirror it.
 */
export function repeatDuplicateTurns(
  graph: SceneGraphLike,
): ReadonlyMap<string, number> {
  const turns = new Map<string, number>();
  const record = lastDuplicate.get(graph);
  record?.pairs.forEach((pair, i) => {
    const source = record.sourcePoses[i]!;
    const copy = poseOf(graph, pair.copyId);
    if (!copy || copy.flipped !== source.flipped) return;
    const turn = wrapSignedDegrees(copy.rotation - source.rotation);
    if (turn !== 0) turns.set(pair.copyId, turn);
  });
  return turns;
}

/** The selected layers none of whose ancestors is also selected. */
function selectionRoots(
  graph: SceneGraphLike,
  selectedIds: ReadonlySet<string>,
): ReadonlySet<string> {
  const roots = new Set<string>();
  for (const id of selectedIds) {
    let parentId = graph.getNode(id)?.parentId ?? null;
    let nested = false;
    while (parentId !== null && !nested) {
      nested = selectedIds.has(parentId);
      parentId = graph.getNode(parentId)?.parentId ?? null;
    }
    if (!nested) roots.add(id);
  }
  return roots;
}
