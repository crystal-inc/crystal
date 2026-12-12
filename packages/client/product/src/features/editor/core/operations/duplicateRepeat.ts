import type { Point } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';

/** One copy and the layer it was made from. */
export interface DuplicatePair {
  readonly sourceId: string;
  readonly copyId: string;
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
const lastDuplicate = new WeakMap<SceneGraphLike, readonly DuplicatePair[]>();

/** Record the duplicate just made on `graph`'s page. */
export function rememberDuplicate(
  graph: SceneGraphLike,
  pairs: readonly DuplicatePair[],
): void {
  if (pairs.length === 0) lastDuplicate.delete(graph);
  else lastDuplicate.set(graph, pairs);
}

/**
 * How far the last duplicate's copies now sit from their originals, in their
 * shared parent's space, when the selection is exactly those copies: the
 * offset a repeated duplicate continues by. Moving the copies (a drag, a
 * nudge) before duplicating again sets the offset; an Alt-drag duplicate
 * carries its own.
 *
 * `null`, and the record dropped, as soon as the selection is anything else,
 * so selecting unrelated layers starts afresh. Also `null` when a copy or
 * original is gone, or the two no longer share a parent (an offset across
 * parents has no single space to repeat in).
 */
export function repeatDuplicateOffset(
  graph: SceneGraphLike,
  selectedIds: ReadonlySet<string>,
): Point | null {
  const pairs = lastDuplicate.get(graph);
  if (!pairs) return null;
  if (
    pairs.length !== selectedIds.size ||
    pairs.some((pair) => !selectedIds.has(pair.copyId))
  ) {
    lastDuplicate.delete(graph);
    return null;
  }
  const [first] = pairs;
  const source = graph.getNode(first!.sourceId);
  const copy = graph.getNode(first!.copyId);
  if (!source || !copy || source.parentId !== copy.parentId) return null;
  return {
    x: copy.components.transform.x - source.components.transform.x,
    y: copy.components.transform.y - source.components.transform.y,
  };
}
