import type * as Y from 'yjs';

/**
 * Which earlier map write a history restoration re-instated.
 *
 * Undo and redo restore a property by WRITING its earlier value again, which
 * creates a new Yjs item. `Y.UndoManager` linked the two through
 * `item.redone`; `HistoryManager` writes plainly, so these tables record the
 * same link: the restoring write → the write whose value it brought back. A
 * provenance check (`SceneGraph.matchesNativeTransformWriteToken`) follows it
 * to recognise a restoration of the exact write it certified, while an
 * independent write of the same value stays unrelated.
 *
 * Writes are named by their Yjs coordinate (`client:clock`), never by the
 * `Y.Item` object: Yjs merges collected neighbouring items into one struct,
 * so an object key would silently lose its entry.
 *
 * Owner: one table pair per `Y.Doc` (weakly held, released with it). Only the
 * keys a caller opts in record lineage (the transform scalars a provenance
 * check reads). Capacity: `MAX_LINKS` per table, oldest first out; a missing
 * link only makes a provenance check decline, which is its safe answer.
 */
const MAX_LINKS = 8192;

interface Lineage {
  readonly displaced: Map<string, string>;
  readonly restored: Map<string, string>;
}

const lineages = new WeakMap<Y.Doc, Lineage>();

function lineageOf(doc: Y.Doc): Lineage {
  let lineage = lineages.get(doc);
  if (!lineage) {
    lineage = { displaced: new Map(), restored: new Map() };
    lineages.set(doc, lineage);
  }
  return lineage;
}

export function writeCoordinate(id: Y.ID): string {
  return `${id.client}:${id.clock}`;
}

function link(table: Map<string, string>, from: string, to: string): void {
  if (from === to) return;
  table.delete(from);
  table.set(from, to);
  if (table.size > MAX_LINKS) {
    const oldest = table.keys().next().value;
    if (oldest !== undefined) table.delete(oldest);
  }
}

/** Record, when a history step is captured, which write `write` displaced. */
export function noteDisplacedWrite(
  doc: Y.Doc,
  write: Y.Item,
  previous: Y.Item,
): void {
  link(
    lineageOf(doc).displaced,
    writeCoordinate(write.id),
    writeCoordinate(previous.id),
  );
}

/** The write `write` displaced, as recorded when its step was captured. */
export function displacedWriteOf(
  doc: Y.Doc,
  write: Y.Item | undefined,
): string | undefined {
  return write
    ? lineages.get(doc)?.displaced.get(writeCoordinate(write.id))
    : undefined;
}

/** Record that `restoring` re-instated the write named `original`. */
export function noteRestoredWrite(
  doc: Y.Doc,
  restoring: Y.Item,
  original: string,
): void {
  link(lineageOf(doc).restored, writeCoordinate(restoring.id), original);
}

/** The write `coordinate` restored, when a history restoration wrote it. */
export function restoredWriteOf(
  doc: Y.Doc,
  coordinate: string,
): string | undefined {
  return lineages.get(doc)?.restored.get(coordinate);
}
