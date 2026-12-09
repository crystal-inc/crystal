/**
 * `CompactDocumentState` — the authoritative compact document: entities, their
 * per-property last-writer-wins cells and the opaque text-body updates.
 *
 * Entities are addressed by `(kind, id)`: each kind is its own id space.
 *
 * Every cell remembers the CLOCK that wrote it: `(seq, op)`, the server
 * sequence of its batch and the op's position in it. A write lands only when
 * its clock is newer than the cell's, so replaying already-sequenced batches in
 * ANY order converges on the same cells (see `replayBatch`). An ABSENT write is
 * kept as a cell too, so an older write delivered later cannot resurrect a
 * removed property.
 *
 * The state is mutable for the sake of 100k-entity documents (a batch touches
 * a handful of cells; copying the entity maps per batch would not); every
 * mutation goes through `applyOps` / `replayBatch` (all-or-nothing) or
 * `settle` / `compactText`.
 */
import { OWNER_RULES, SYS_TOMBSTONE } from './keys';
import {
  ENTITY_KINDS,
  type EntityKind,
  type EntityRef,
  type JsonValue,
  type Placement,
} from './types';

/** `(seq, op)` — server sequence, then op index within the batch. */
export interface Clock {
  readonly seq: number;
  readonly op: number;
}

export function compareClocks(a: Clock, b: Clock): number {
  return a.seq !== b.seq ? a.seq - b.seq : a.op - b.op;
}

/**
 * A property cell. `value === undefined` is an ABSENT write.
 *
 * Cells are IMMUTABLE: a write replaces the cell. A decoded snapshot shares one
 * cell object among every property that holds the same value at the snapshot
 * clock, and the value itself among every cell that holds it.
 */
export interface Cell {
  readonly value: JsonValue | undefined;
  readonly seq: number;
  readonly op: number;
}

export interface EntityRecord {
  readonly kind: EntityKind;
  readonly id: string;
  /**
   * The clock of the earliest create, or `null` while only writes that FOLLOW
   * the create have been replayed (an out-of-order delivery). An uncreated
   * record is invisible to every read.
   */
  created: Clock | null;
  readonly props: Map<string, Cell>;
}

export interface TextUpdate {
  readonly seq: number;
  readonly op: number;
  readonly bytes: Uint8Array;
}

/** Read access shared by the state and the in-batch validation overlay. */
export interface DocumentView {
  exists(kind: EntityKind, id: string): boolean;
  get(kind: EntityKind, id: string, key: string): JsonValue | undefined;
}

/** A placement value as stored, or `null` when it is not one. */
export function readPlacement(value: JsonValue | undefined): Placement | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return null;
  const { parentId, parentKind, index } = value as {
    parentId?: unknown;
    parentKind?: unknown;
    index?: unknown;
  };
  if (typeof index !== 'string') return null;
  if (parentId !== null && typeof parentId !== 'string') return null;
  if (
    parentKind !== undefined &&
    !(ENTITY_KINDS as readonly unknown[]).includes(parentKind)
  )
    return null;
  return parentKind === undefined
    ? { parentId, index }
    : { parentId, parentKind: parentKind as EntityKind, index };
}

/** The kind a placement's parent is, its own `parentKind` or the rule's default. */
export function placementParentKind(
  kind: EntityKind,
  placement: Placement,
): EntityKind | null {
  if (placement.parentId === null) return null;
  if (placement.parentKind !== undefined) return placement.parentKind;
  return (
    OWNER_RULES[kind]?.parents.find(
      (parent): parent is EntityKind => parent !== null,
    ) ?? null
  );
}

/** The entity that owns `(kind, id)` (placement parent, Token Set, Theme Group), or null. */
export function ownerOf(
  view: DocumentView,
  kind: EntityKind,
  id: string,
): EntityRef | null {
  const rule = OWNER_RULES[kind];
  if (rule === null) return null;
  const raw = view.get(kind, id, rule.key);
  if (rule.placement) {
    const placement = readPlacement(raw);
    if (placement === null || placement.parentId === null) return null;
    const parentKind = placementParentKind(kind, placement);
    return parentKind === null
      ? null
      : { kind: parentKind, id: placement.parentId };
  }
  const parentKind = rule.parents.find(
    (parent): parent is EntityKind => parent !== null,
  );
  return typeof raw === 'string' && parentKind
    ? { kind: parentKind, id: raw }
    : null;
}

export function isTombstoned(
  view: DocumentView,
  kind: EntityKind,
  id: string,
): boolean {
  return view.get(kind, id, SYS_TOMBSTONE) === true;
}

/**
 * Whether `(kind, id)` is deleted: its own tombstone, or a deletion it
 * inherits through its owner chain ({@link inheritsDeletion}).
 */
export function isDeleted(
  view: DocumentView,
  kind: EntityKind,
  id: string,
  bound: number,
): boolean {
  if (!view.exists(kind, id)) return false;
  if (isTombstoned(view, kind, id)) return true;
  return inheritsDeletion(view, kind, id, bound);
}

/**
 * Whether a tombstone above `(kind, id)` deletes it. A page, page group or
 * Token Set takes everything it owns with it; a NODE's tombstone does not
 * reach the nodes placed under it. Deleting a node tombstones its subtree node
 * by node, so a node under a tombstoned parent is an ORPHAN — a child a peer
 * added while the parent was being deleted — and it stays live as a root of
 * the page its placement chain reaches, exactly as the engine projects an
 * orphan (the Yjs graph's rooted forest, the compact client's own-tombstone
 * liveness). The walk is bounded so a corrupted (cyclic) chain answers `true`
 * rather than looping.
 */
export function inheritsDeletion(
  view: DocumentView,
  kind: EntityKind,
  id: string,
  bound: number,
): boolean {
  let current = ownerOf(view, kind, id);
  for (let steps = 0; current !== null; steps++) {
    if (steps > bound) return true;
    if (!view.exists(current.kind, current.id)) return false;
    if (current.kind !== 'node' && isTombstoned(view, current.kind, current.id))
      return true;
    current = ownerOf(view, current.kind, current.id);
  }
  return false;
}

function emptyKindMaps<T>(): Record<EntityKind, Map<string, T>> {
  return Object.fromEntries(
    ENTITY_KINDS.map((kind) => [kind, new Map<string, T>()]),
  ) as Record<EntityKind, Map<string, T>>;
}

export class CompactDocumentState implements DocumentView {
  /** The sequence of the newest batch this state holds. */
  headSeq = 0;
  /** Records by kind, then id — every kind is its own id space. */
  readonly entities: Readonly<Record<EntityKind, Map<string, EntityRecord>>> =
    emptyKindMaps();
  /** Text-body updates of nodes, by node id, in clock order. */
  readonly text = new Map<string, TextUpdate[]>();

  /** How many records exist (an upper bound for any owner-chain walk). */
  get size(): number {
    let size = 0;
    for (const kind of ENTITY_KINDS) size += this.entities[kind].size;
    return size;
  }

  exists(kind: EntityKind, id: string): boolean {
    return this.entities[kind].get(id)?.created != null;
  }

  get(kind: EntityKind, id: string, key: string): JsonValue | undefined {
    const record = this.entities[kind].get(id);
    return record?.created ? record.props.get(key)?.value : undefined;
  }

  /** Every created entity of `kind`, live or tombstoned. */
  *ids(kind: EntityKind): IterableIterator<string> {
    for (const [id, record] of this.entities[kind])
      if (record.created) yield id;
  }

  /** Present (non-ABSENT) properties of one entity, in insertion order. */
  *props(kind: EntityKind, id: string): IterableIterator<[string, JsonValue]> {
    const record = this.entities[kind].get(id);
    if (!record?.created) return;
    for (const [key, cell] of record.props) {
      if (cell.value !== undefined) yield [key, cell.value];
    }
  }

  isTombstoned(kind: EntityKind, id: string): boolean {
    return isTombstoned(this, kind, id);
  }

  isDeleted(kind: EntityKind, id: string): boolean {
    return isDeleted(this, kind, id, this.size);
  }

  ownerOf(kind: EntityKind, id: string): EntityRef | null {
    return ownerOf(this, kind, id);
  }

  textUpdates(id: string): readonly Uint8Array[] {
    return (this.text.get(id) ?? []).map((update) => update.bytes);
  }

  /**
   * An independent copy with every cell, clock, ABSENT write, uncreated record
   * and text update — the same `canonicalCells()` as this state, as an
   * encode with clocks and a decode would give, without either. Cells, clocks,
   * values and text updates are immutable and shared; the maps and per-node
   * update lists that writes change are the copy's own.
   */
  clone(): CompactDocumentState {
    const copy = new CompactDocumentState();
    copy.headSeq = this.headSeq;
    for (const kind of ENTITY_KINDS) {
      const into = copy.entities[kind];
      for (const [id, record] of this.entities[kind]) {
        into.set(id, {
          kind,
          id,
          created: record.created,
          props: new Map(record.props),
        });
      }
    }
    for (const [id, updates] of this.text) copy.text.set(id, [...updates]);
    return copy;
  }

  // --- Clocked writes (used by the batch appliers only) ---

  /** @internal The record, made uncreated when a later write arrives first. */
  record(kind: EntityKind, id: string): EntityRecord {
    const byId = this.entities[kind];
    let record = byId.get(id);
    if (!record) {
      record = { kind, id, created: null, props: new Map() };
      byId.set(id, record);
    }
    return record;
  }

  /** @internal The creation clock comes from the EARLIEST create. */
  mergeCreate(kind: EntityKind, id: string, clock: Clock): EntityRecord {
    const record = this.record(kind, id);
    if (record.created === null || compareClocks(clock, record.created) < 0)
      record.created = clock;
    return record;
  }

  /** @internal Returns whether the cell changed. */
  mergeSet(
    record: EntityRecord,
    key: string,
    value: JsonValue | undefined,
    clock: Clock,
  ): boolean {
    const cell = record.props.get(key);
    if (cell && compareClocks(clock, cell) <= 0) return false;
    // A NEW cell, never a mutation: a decoded snapshot shares one cell among
    // every property holding the same value (`decodeSnapshot`).
    record.props.set(key, { value, seq: clock.seq, op: clock.op });
    return true;
  }

  /** @internal Text updates are a set keyed by clock; Yjs merges them in any order. */
  mergeText(id: string, bytes: Uint8Array, clock: Clock): void {
    const updates = this.text.get(id) ?? [];
    const at = updates.findIndex((update) => compareClocks(update, clock) >= 0);
    if (at !== -1 && compareClocks(updates[at]!, clock) === 0) return;
    const entry: TextUpdate = { seq: clock.seq, op: clock.op, bytes };
    if (at === -1) updates.push(entry);
    else updates.splice(at, 0, entry);
    this.text.set(id, updates);
  }

  /**
   * Replace a node's text updates up to `upTo` with one merged update (the host
   * merges with Yjs; this package cannot). Updates newer than `upTo` are kept.
   */
  compactText(id: string, merged: Uint8Array, upTo: Clock): void {
    const updates = this.text.get(id);
    if (!updates) return;
    const newer = updates.filter((update) => compareClocks(update, upTo) > 0);
    this.text.set(id, [
      { seq: upTo.seq, op: upTo.op, bytes: merged },
      ...newer,
    ]);
  }

  /**
   * Re-base the state as a SNAPSHOT at `seq`: ABSENT cells and uncreated
   * records are dropped, and every remaining cell (and text update) takes a
   * clock at `seq` that any later batch beats — exactly what decoding an
   * encoded snapshot of this state produces. A migration builds a state with
   * its own internal sequence, then settles it at the document's real one.
   */
  settle(seq: number): void {
    if (!Number.isSafeInteger(seq) || seq < 0)
      throw new RangeError(`invalid seq ${seq}`);
    for (const kind of ENTITY_KINDS) {
      for (const [id, record] of this.entities[kind]) {
        if (record.created === null) {
          this.entities[kind].delete(id);
          continue;
        }
        record.created = { seq, op: -1 };
        for (const [key, cell] of record.props) {
          if (cell.value === undefined) {
            record.props.delete(key);
            continue;
          }
          if (cell.seq !== seq || cell.op !== -1)
            record.props.set(key, { value: cell.value, seq, op: -1 });
        }
      }
    }
    for (const [id, updates] of this.text) {
      this.text.set(
        id,
        updates.map((update, i) => ({
          seq,
          op: i - updates.length,
          bytes: update.bytes,
        })),
      );
    }
    this.headSeq = seq;
  }

  /**
   * Every cell with its clock, canonically ordered — what two states that must
   * have CONVERGED are compared on (an encoded snapshot drops clocks and ABSENT
   * cells, so it compares only the live view).
   */
  canonicalCells(): string {
    const out: unknown[] = [];
    for (const kind of ENTITY_KINDS) {
      for (const id of [...this.entities[kind].keys()].sort()) {
        const record = this.entities[kind].get(id)!;
        const keys = [...record.props.keys()].sort();
        out.push([
          kind,
          id,
          record.created?.seq ?? null,
          record.created?.op ?? null,
          keys.map((key) => {
            const cell = record.props.get(key)!;
            return [
              key,
              cell.value === undefined ? '∅' : cell.value,
              cell.seq,
              cell.op,
            ];
          }),
        ]);
      }
    }
    const text = [...this.text.keys()]
      .sort()
      .map((id) => [
        id,
        this.text
          .get(id)!
          .map((update) => [update.seq, update.op, [...update.bytes]]),
      ]);
    return JSON.stringify([out, text]);
  }
}
