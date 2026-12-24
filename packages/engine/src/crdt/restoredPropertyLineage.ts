import * as Y from 'yjs';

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
 * Writes are named by their Yjs coordinate (the immutable client + clock of
 * `Y.ID`), never by the `Y.Item` object: Yjs merges collected neighbouring
 * items into one struct, so an object key would silently lose its entry. The
 * numbers are looked up as they are: a commit links every transform value it
 * writes, and naming each write with a string costs more than the link.
 *
 * Owner: one table pair per `Y.Doc` (weakly held, released with it). Only the
 * keys a caller opts in record lineage (the transform scalars a provenance
 * check reads). Capacity: `MAX_LINKS` per table, oldest first out; a missing
 * link only makes a provenance check decline, which is its safe answer.
 */
const MAX_LINKS = 8192;

/**
 * A bounded `from → to` table that forgets its oldest link first.
 *
 * The order lives in a ring beside the map rather than in the map's own
 * insertion order: evicting through `map.keys().next()` walks every entry the
 * map has deleted since its last rehash, so a commit of a hundred thousand
 * writes (each one link in, one link out once the table is full) paid for
 * the whole backlog on every write.
 */
class BoundedLinks {
  /** client → clock → the linked write. */
  private readonly links = new Map<number, Map<number, Y.ID>>();
  private readonly order: Y.ID[] = [];
  private next = 0;

  get(from: Y.ID): Y.ID | undefined {
    return this.links.get(from.client)?.get(from.clock);
  }

  link(from: Y.ID, to: Y.ID): void {
    if (Y.compareIDs(from, to)) return;
    if (!this.links.get(from.client)?.has(from.clock)) {
      if (this.order.length < MAX_LINKS) {
        this.order.push(from);
      } else {
        this.forget(this.order[this.next]!);
        this.order[this.next] = from;
        this.next = (this.next + 1) % MAX_LINKS;
      }
    }
    let ofClient = this.links.get(from.client);
    if (!ofClient) this.links.set(from.client, (ofClient = new Map()));
    ofClient.set(from.clock, to);
  }

  private forget(from: Y.ID): void {
    const ofClient = this.links.get(from.client);
    if (ofClient?.delete(from.clock) && ofClient.size === 0)
      this.links.delete(from.client);
  }
}

interface Lineage {
  readonly displaced: BoundedLinks;
  readonly restored: BoundedLinks;
}

const lineages = new WeakMap<Y.Doc, Lineage>();

function lineageOf(doc: Y.Doc): Lineage {
  let lineage = lineages.get(doc);
  if (!lineage) {
    lineage = { displaced: new BoundedLinks(), restored: new BoundedLinks() };
    lineages.set(doc, lineage);
  }
  return lineage;
}

export function writeCoordinate(id: Y.ID): string {
  return `${id.client}:${id.clock}`;
}

/** Record, when a history step is captured, which write `write` displaced. */
export function noteDisplacedWrite(
  doc: Y.Doc,
  write: Y.Item,
  previous: Y.Item,
): void {
  lineageOf(doc).displaced.link(write.id, previous.id);
}

/** The write `write` displaced, as recorded when its step was captured. */
export function displacedWriteOf(
  doc: Y.Doc,
  write: Y.Item | undefined,
): Y.ID | undefined {
  return write ? lineages.get(doc)?.displaced.get(write.id) : undefined;
}

/** Record that `restoring` re-instated the write named `original`. */
export function noteRestoredWrite(
  doc: Y.Doc,
  restoring: Y.Item,
  original: Y.ID,
): void {
  lineageOf(doc).restored.link(restoring.id, original);
}

/** The write `write` restored, when a history restoration wrote it. */
export function restoredWriteOf(doc: Y.Doc, write: Y.ID): Y.ID | undefined {
  return lineages.get(doc)?.restored.get(write);
}
