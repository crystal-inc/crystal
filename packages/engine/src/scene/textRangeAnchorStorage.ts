/**
 * Storage boundary for text-colour range anchors.
 *
 * In memory a {@link TextColorRange} may carry `anchor` — JSON of Yjs
 * relative positions that let it follow insertions in the text it addresses.
 * Those positions are CRDT item ids, so they must not become part of a
 * persisted identity: a valueSources map key or an instance-override key that
 * embeds them changes whenever the text is recreated (clone, snapshot, a
 * future per-node text body) and cannot be a stable last-writer-wins key.
 *
 * Persisted ranges are therefore `{ from, to, id }`. The anchor of each id is
 * kept beside them in an anchor table — one node-level scalar key per id under
 * the referencing component's prefix (`<prefix><id> → anchor`) — and restored
 * on read. Everything above the storage layer keeps seeing the same in-memory
 * ranges it always has. A missing anchor degrades to the numeric fallback,
 * exactly as an unresolvable anchor already does.
 */
import type * as Y from 'yjs';
import {
  textColorRangeId,
  type TextColorRange,
} from '../nodes/text/textColorRange';

/** Strip the CRDT endpoints off a range, recording them under its id. */
export function dehydrateTextColorRange(
  range: TextColorRange,
  anchors: Map<string, string>,
): TextColorRange {
  if (range.anchor === undefined) return range;
  const id = range.id ?? textColorRangeId(range.anchor);
  anchors.set(id, range.anchor);
  return { from: range.from, to: range.to, id };
}

/**
 * Restore a persisted range's CRDT endpoints from its anchor table. A range
 * whose id is the derived id of its anchor reads back in the exact shape it
 * was written in (`{ from, to, anchor }`), so a write/read round trip is the
 * identity on in-memory values.
 */
export function rehydrateTextColorRange(
  range: TextColorRange,
  readAnchor: (id: string) => unknown,
): TextColorRange {
  if (range.anchor !== undefined || typeof range.id !== 'string') return range;
  const anchor = readAnchor(range.id);
  if (typeof anchor !== 'string') return range;
  return textColorRangeId(anchor) === range.id
    ? { from: range.from, to: range.to, anchor }
    : { from: range.from, to: range.to, id: range.id, anchor };
}

export function readTextRangeAnchor(
  yNode: Y.Map<unknown>,
  prefix: string,
  id: string,
): unknown {
  return yNode.get(`${prefix}${id}`);
}

/**
 * Diff the anchor table under `prefix` onto exactly `anchors`. Only anchors
 * this writer can see are removed, so a concurrent peer's new range keeps its
 * anchor.
 */
export function writeTextRangeAnchors(
  yNode: Y.Map<unknown>,
  prefix: string,
  anchors: ReadonlyMap<string, string>,
): void {
  for (const key of [...yNode.keys()]) {
    if (key.startsWith(prefix) && !anchors.has(key.slice(prefix.length)))
      yNode.delete(key);
  }
  writeInitialTextRangeAnchors(yNode, prefix, anchors, true);
}

/** Initial writer for a detached node shell: sets without reading. */
export function writeInitialTextRangeAnchors(
  yNode: Y.Map<unknown>,
  prefix: string,
  anchors: ReadonlyMap<string, string>,
  attached = false,
): void {
  for (const [id, anchor] of anchors) {
    const key = `${prefix}${id}`;
    if (!attached || yNode.get(key) !== anchor) yNode.set(key, anchor);
  }
}
