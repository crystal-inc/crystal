/**
 * Y.Map-shaped views over a compact node, so the engine's ONE node codec
 * (`scene/shadow.ts` readers, `scene/nodeWrites.ts` / `collectionItems.ts`
 * writers) serves the compact store unchanged.
 *
 * - {@link CompactNodeReadView} answers the reads `rebuildShadow` makes: a
 *   plain key from the effective properties, a nested member (fills, value
 *   sources, …) as a plain stand-in (`Map` rows, `Map` entries), the text body
 *   as an {@link ExternalTextBody}.
 * - {@link CompactNodeWriteView} answers the reads AND records the writes the
 *   node writers make. A nested member a writer touches is materialized into a
 *   scratch Y.Doc (so the writer works on a real, integrated Y type), and
 *   diffed back into per-member properties when the write finishes.
 */
import * as Y from 'yjs';
import type { JsonValue } from '@repo/document-ops';
import {
  readPlacement,
  SYS_PLACEMENT as COMPACT_PLACEMENT,
} from '@repo/document-ops';
import {
  SYS_ID,
  SYS_INDEX,
  SYS_PARENT_ID,
  SYS_PLACEMENT,
  TEXT_BODY,
  TEXT_DOC,
} from '../scene/keys';
import {
  externalTextBody,
  type ExternalTextBody,
} from '../scene/textBodyStore';
import type { CompactDocument } from './CompactDocument';
import { jsonEqual } from '../utils/equality';
import { PropertyCursor } from './CompactDocument';
import {
  COMPACT_COLLECTIONS,
  COMPACT_NESTED_MAPS,
  entryKey,
  itemKey,
  presentKey,
  ROW_ID,
} from './nodeCodec';

/** The node-storage surface the engine's readers and writers use. */
export type NodeStorage = Y.Map<unknown>;

const isMember = (key: string): boolean =>
  COMPACT_COLLECTIONS.has(key) || COMPACT_NESTED_MAPS.has(key);

/** One node's nested members, grouped from its flat properties in one pass. */
interface NestedMembers {
  /** Member → present marker set. */
  readonly present: Set<string>;
  /** Collection → [id, fields] rows. */
  readonly rows: Map<string, [string, Record<string, JsonValue>][]>;
  /** Map member → [key, value] entries. */
  readonly entries: Map<string, [string, JsonValue][]>;
  /** Plain keys, in property order. */
  readonly plain: string[];
}

/** `member:` prefixes by the first character code of the member name, so a
 * plain key (the large majority) is told apart with one lookup instead of a
 * slice and two set probes. */
const MEMBER_PREFIXES: ReadonlyMap<
  number,
  readonly (readonly [string, string, boolean])[]
> = (() => {
  const byChar = new Map<number, [string, string, boolean][]>();
  const add = (member: string, collection: boolean) => {
    const code = member.charCodeAt(0);
    let list = byChar.get(code);
    if (!list) byChar.set(code, (list = []));
    list.push([member, `${member}:`, collection]);
  };
  for (const member of COMPACT_COLLECTIONS) add(member, true);
  for (const member of COMPACT_NESTED_MAPS) add(member, false);
  return byChar;
})();

/** A row id or entry key as stored (`encodeURIComponent`), decoded only when it needs to be. */
const decodeMemberKey = (encoded: string): string =>
  encoded.indexOf('%') === -1 ? encoded : decodeURIComponent(encoded);

function groupMembers(
  doc: CompactDocument | PropertyCursor,
  id: string,
): NestedMembers {
  const nested: NestedMembers = {
    present: new Set(),
    rows: new Map(),
    entries: new Map(),
    plain: [],
  };
  const visit = (key: string, value: JsonValue): void => {
    const candidates = MEMBER_PREFIXES.get(key.charCodeAt(0));
    if (candidates !== undefined) {
      for (const [member, prefix, collection] of candidates) {
        if (!key.startsWith(prefix)) continue;
        const restAt = prefix.length;
        if (key.length === restAt + 7 && key.endsWith('present')) {
          nested.present.add(member);
          return;
        }
        if (collection && key.startsWith('item:', restAt)) {
          let rows = nested.rows.get(member);
          if (!rows) nested.rows.set(member, (rows = []));
          rows.push([
            decodeMemberKey(key.slice(restAt + 5)),
            value as Record<string, JsonValue>,
          ]);
          return;
        }
        if (!collection && key.startsWith('entry:', restAt)) {
          let entries = nested.entries.get(member);
          if (!entries) nested.entries.set(member, (entries = []));
          entries.push([decodeMemberKey(key.slice(restAt + 6)), value]);
          return;
        }
        break;
      }
    }
    nested.plain.push(key);
  };
  if (doc instanceof PropertyCursor) doc.forEach(visit);
  else doc.forEachProp('node', id, visit);
  return nested;
}

function sortRows(
  rows: [string, Record<string, JsonValue>][],
): [string, Record<string, JsonValue>][] {
  return [...rows].sort(([aId, a], [bId, b]) => {
    const ai = String(a[SYS_INDEX] ?? '');
    const bi = String(b[SYS_INDEX] ?? '');
    return ai < bi ? -1 : ai > bi ? 1 : aId < bId ? -1 : aId > bId ? 1 : 0;
  });
}

/** The `sys:placement` a node reader sees: a page root reads as `parentId: null`. */
export function enginePlacement(
  doc: CompactDocument,
  id: string,
  cursor?: PropertyCursor,
): { parentId: string | null; index: string } | undefined {
  const placement = readPlacement(
    cursor
      ? cursor.get(COMPACT_PLACEMENT)
      : doc.get('node', id, COMPACT_PLACEMENT),
  );
  if (!placement) return undefined;
  const parentId =
    placement.parentId === null ||
    (placement.parentKind !== undefined && placement.parentKind !== 'node')
      ? null
      : placement.parentId;
  return { parentId, index: placement.index };
}

/**
 * Read-only node view for decoding. `reset(id)` re-targets it, so a bulk
 * decode reuses one view.
 */
export class CompactNodeReadView {
  private readonly store: CompactDocument;
  private id = '';
  private cursor: PropertyCursor | null = null;
  private nested: NestedMembers | null = null;

  constructor(doc: CompactDocument) {
    this.store = doc;
  }

  reset(id: string): NodeStorage {
    this.id = id;
    this.cursor = this.store.cursor('node', id);
    this.nested = null;
    return this as unknown as NodeStorage;
  }

  private members(): NestedMembers {
    return (this.nested ??= groupMembers(this.cursor!, this.id));
  }

  get(key: string): unknown {
    if (key === SYS_ID) return this.id;
    if (key === SYS_PLACEMENT)
      return enginePlacement(this.store, this.id, this.cursor!);
    if (key === SYS_PARENT_ID || key === SYS_INDEX || key === TEXT_DOC)
      return undefined;
    if (key === TEXT_BODY) return this.textBody();
    if (isMember(key)) return this.member(key);
    return this.cursor!.get(key);
  }

  has(key: string): boolean {
    return this.get(key) !== undefined;
  }

  private textBody(): ExternalTextBody | undefined {
    if (this.cursor!.get(TEXT_BODY) !== true) return undefined;
    const id = this.id;
    const bodies = this.store.bodies;
    return externalTextBody(() => bodies.fragment(id));
  }

  /** A nested member as the readers walk it: `forEach(value, key)` over
   * rows / entries, without building the Y types or Maps they stand for. */
  private member(key: string): unknown {
    const nested = this.members();
    if (!nested.present.has(key)) return undefined;
    if (COMPACT_COLLECTIONS.has(key)) {
      return sortRows(nested.rows.get(key) ?? []).map(([rowId, fields]) => ({
        forEach(fn: (value: unknown, field: string) => void) {
          for (const field in fields) fn(fields[field], field);
          fn(rowId, ROW_ID);
        },
      }));
    }
    const entries = nested.entries.get(key) ?? [];
    return {
      forEach(fn: (value: unknown, entry: string) => void) {
        for (const [entry, value] of entries) fn(value, entry);
      },
    };
  }

  *entries(): IterableIterator<[string, unknown]> {
    for (const key of this.keyList()) yield [key, this.get(key)];
  }

  *keys(): IterableIterator<string> {
    yield* this.keyList();
  }

  [Symbol.iterator](): IterableIterator<[string, unknown]> {
    return this.entries();
  }

  forEach(fn: (value: unknown, key: string) => void): void {
    for (const [key, value] of this.entries()) fn(value, key);
  }

  private keyList(): string[] {
    const nested = this.members();
    const keys = [SYS_ID];
    if (this.cursor!.get(COMPACT_PLACEMENT) !== undefined)
      keys.push(SYS_PLACEMENT);
    for (const key of nested.plain)
      if (key !== COMPACT_PLACEMENT) keys.push(key);
    for (const member of nested.present) keys.push(member);
    return keys;
  }
}

type DeletedValue = typeof DELETED_VALUE;
const DELETED_VALUE: unique symbol = Symbol('compact.write.deleted');

interface MemberState {
  /** The materialized (integrated) type, or `null` once deleted. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Yjs type variance.
  type: Y.AbstractType<any> | null;
  mode: 'existing' | 'replaced' | 'deleted';
}

/**
 * Scratch documents the write view materializes nested members into. One
 * doc is reused for a bounded number of writes, then replaced, so deleted
 * scratch content never accumulates.
 */
export class CompactScratch {
  private doc: Y.Doc | null = null;
  private uses = 0;
  private serial = 0;
  private readonly clientID: number;

  constructor(clientID: number) {
    this.clientID = clientID;
  }

  /** A fresh, integrated Y.Map; `release` deletes it. */
  slot(): { readonly map: Y.Map<unknown>; release(): void } {
    if (!this.doc || this.uses >= 512) {
      this.doc?.destroy();
      this.doc = new Y.Doc();
      this.doc.clientID = this.clientID;
      this.uses = 0;
    }
    this.uses++;
    const doc = this.doc;
    const root = doc.getMap<Y.Map<unknown>>('slots');
    const name = `s${++this.serial}`;
    root.set(name, new Y.Map());
    const map = root.get(name)!;
    return {
      map,
      release: () => {
        if (!doc.isDestroyed) root.delete(name);
      },
    };
  }

  destroy(): void {
    this.doc?.destroy();
    this.doc = null;
  }
}

/** What a finished write view stores. */
export interface CompactNodeWrites {
  readonly sets: readonly (readonly [string, JsonValue | undefined])[];
  /** A text body carrier was attached: its log entries (a new body). */
  readonly textBody: readonly Uint8Array[] | null;
}

/**
 * A recording node view for one write call. Reads answer the effective state
 * plus this call's own writes; {@link finish} returns the property writes.
 */
export class CompactNodeWriteView {
  private readonly store: CompactDocument;
  private readonly id: string;
  private readonly scratch: CompactScratch;
  private readonly scalars = new Map<string, JsonValue | DeletedValue>();
  private readonly members = new Map<string, MemberState>();
  private slotHandle: { readonly map: Y.Map<unknown>; release(): void } | null =
    null;
  private carrier: Y.Array<Uint8Array> | null = null;

  constructor(doc: CompactDocument, id: string, scratch: CompactScratch) {
    this.store = doc;
    this.id = id;
    this.scratch = scratch;
  }

  get storage(): NodeStorage {
    return this as unknown as NodeStorage;
  }

  /** The scratch document, as a node map's `doc` (writers read its client id). */
  get doc(): Y.Doc {
    return this.slot().doc!;
  }

  private slot(): Y.Map<unknown> {
    return (this.slotHandle ??= this.scratch.slot()).map;
  }

  get(key: string): unknown {
    if (key === SYS_ID) return this.id;
    if (key === SYS_PLACEMENT) return enginePlacement(this.store, this.id);
    if (key === SYS_PARENT_ID || key === SYS_INDEX || key === TEXT_DOC)
      return undefined;
    if (key === TEXT_BODY) {
      const state = this.members.get(key);
      if (state) return state.mode === 'deleted' ? undefined : state.type;
      if (this.store.get('node', this.id, TEXT_BODY) !== true) return undefined;
      const id = this.id;
      const bodies = this.store.bodies;
      return externalTextBody(() => bodies.fragment(id));
    }
    if (isMember(key)) return this.member(key);
    const own = this.scalars.get(key);
    if (own !== undefined) return own === DELETED_VALUE ? undefined : own;
    return this.store.get('node', this.id, key);
  }

  has(key: string): boolean {
    return this.get(key) !== undefined;
  }

  set(key: string, value: unknown): unknown {
    if (key === SYS_ID || key === TEXT_DOC) return value;
    if (key === SYS_PLACEMENT || key === SYS_PARENT_ID || key === SYS_INDEX)
      throw new Error(
        'CompactNodeWriteView: placement is written by the graph',
      );
    if (key === TEXT_BODY || isMember(key)) {
      if (!(value instanceof Y.AbstractType))
        throw new Error(`CompactNodeWriteView: ${key} must be a Y type`);
      const slot = this.slot();
      slot.set(key, value);
      const type = slot.get(key) as Y.AbstractType<unknown>;
      this.members.set(key, { type, mode: 'replaced' });
      if (key === TEXT_BODY) this.carrier = type as Y.Array<Uint8Array>;
      return type;
    }
    this.scalars.set(key, value as JsonValue);
    return value;
  }

  delete(key: string): void {
    if (key === SYS_ID || key === TEXT_DOC) return;
    if (key === TEXT_BODY || isMember(key)) {
      const state = this.members.get(key);
      if (state?.type) this.slot().delete(key);
      const present =
        key === TEXT_BODY
          ? this.store.get('node', this.id, TEXT_BODY) === true
          : this.store.has('node', this.id, presentKey(key));
      if (present || state)
        this.members.set(key, { type: null, mode: 'deleted' });
      if (key === TEXT_BODY) this.carrier = null;
      return;
    }
    this.scalars.set(key, DELETED_VALUE);
  }

  private member(key: string): unknown {
    const state = this.members.get(key);
    if (state) return state.mode === 'deleted' ? undefined : state.type;
    if (!this.store.has('node', this.id, presentKey(key))) return undefined;
    const slot = this.slot();
    const nested = groupMembers(this.store, this.id);
    if (COMPACT_COLLECTIONS.has(key)) {
      const array = new Y.Array<Y.Map<unknown>>();
      slot.set(key, array);
      const integrated = slot.get(key) as Y.Array<Y.Map<unknown>>;
      integrated.push(
        sortRows(nested.rows.get(key) ?? []).map(([rowId, fields]) => {
          const row = new Y.Map<unknown>();
          for (const [field, value] of Object.entries(fields))
            row.set(field, value);
          row.set(ROW_ID, rowId);
          return row;
        }),
      );
      this.members.set(key, { type: integrated, mode: 'existing' });
      return integrated;
    }
    const map = new Y.Map<unknown>();
    slot.set(key, map);
    const integrated = slot.get(key) as Y.Map<unknown>;
    for (const [entry, value] of nested.entries.get(key) ?? [])
      integrated.set(entry, value);
    this.members.set(key, { type: integrated, mode: 'existing' });
    return integrated;
  }

  *keys(): IterableIterator<string> {
    yield* this.keyList();
  }

  *entries(): IterableIterator<[string, unknown]> {
    for (const key of this.keyList()) yield [key, this.get(key)];
  }

  [Symbol.iterator](): IterableIterator<[string, unknown]> {
    return this.entries();
  }

  forEach(fn: (value: unknown, key: string) => void): void {
    for (const [key, value] of this.entries()) fn(value, key);
  }

  /** A snapshot of the top-level keys as a Yjs node map would list them. */
  private keyList(): string[] {
    const keys = new Set<string>([SYS_ID]);
    const nested = groupMembers(this.store, this.id);
    for (const key of nested.plain) {
      if (key === COMPACT_PLACEMENT) keys.add(SYS_PLACEMENT);
      else if (key === TEXT_BODY) continue;
      else if (this.scalars.get(key) !== DELETED_VALUE) keys.add(key);
    }
    for (const member of nested.present) keys.add(member);
    if (this.store.get('node', this.id, TEXT_BODY) === true)
      keys.add(TEXT_BODY);
    for (const [key, value] of this.scalars)
      if (value !== DELETED_VALUE) keys.add(key);
    for (const [key, state] of this.members) {
      if (state.mode === 'deleted') keys.delete(key);
      else keys.add(key);
    }
    return [...keys];
  }

  /** The property writes this view recorded, in order. */
  finish(): CompactNodeWrites {
    const sets: [string, JsonValue | undefined][] = [];
    for (const [key, value] of this.scalars)
      sets.push([key, value === DELETED_VALUE ? undefined : value]);
    let textBody: Uint8Array[] | null = null;
    if (this.members.size > 0) {
      const nested = groupMembers(this.store, this.id);
      for (const [member, state] of this.members) {
        if (member === TEXT_BODY) {
          if (state.mode === 'deleted') sets.push([TEXT_BODY, undefined]);
          else if (this.carrier) textBody = this.carrier.toArray();
          continue;
        }
        if (COMPACT_COLLECTIONS.has(member))
          this.finishCollection(member, state, nested, sets);
        else this.finishMap(member, state, nested, sets);
      }
    }
    this.slotHandle?.release();
    this.slotHandle = null;
    return { sets, textBody };
  }

  private finishCollection(
    member: string,
    state: MemberState,
    nested: NestedMembers,
    sets: [string, JsonValue | undefined][],
  ): void {
    const existing = new Map(nested.rows.get(member) ?? []);
    if (state.mode === 'deleted') {
      if (nested.present.has(member))
        sets.push([presentKey(member), undefined]);
      for (const rowId of existing.keys())
        sets.push([itemKey(member, rowId), undefined]);
      return;
    }
    const rows = new Map<string, Record<string, JsonValue>>();
    for (const row of (state.type as Y.Array<Y.Map<unknown>>).toArray()) {
      const fields: Record<string, JsonValue> = {};
      let rowId: string | undefined;
      for (const [field, value] of row) {
        if (field === ROW_ID) rowId = value as string;
        else
          fields[field] = (
            value instanceof Y.AbstractType ? value.toJSON() : value
          ) as JsonValue;
      }
      if (rowId !== undefined) rows.set(rowId, fields);
    }
    if (state.mode === 'replaced') sets.push([presentKey(member), true]);
    for (const rowId of existing.keys())
      if (!rows.has(rowId)) sets.push([itemKey(member, rowId), undefined]);
    for (const [rowId, fields] of rows) {
      const before = existing.get(rowId);
      if (
        state.mode === 'replaced' ||
        before === undefined ||
        !jsonEqual(before, fields)
      )
        sets.push([itemKey(member, rowId), fields]);
    }
  }

  private finishMap(
    member: string,
    state: MemberState,
    nested: NestedMembers,
    sets: [string, JsonValue | undefined][],
  ): void {
    const existing = new Map(nested.entries.get(member) ?? []);
    if (state.mode === 'deleted') {
      if (nested.present.has(member))
        sets.push([presentKey(member), undefined]);
      for (const key of existing.keys())
        sets.push([entryKey(member, key), undefined]);
      return;
    }
    const entries = new Map<string, JsonValue>();
    for (const [key, value] of state.type as Y.Map<unknown>)
      entries.set(
        key,
        (value instanceof Y.AbstractType ? value.toJSON() : value) as JsonValue,
      );
    if (state.mode === 'replaced') sets.push([presentKey(member), true]);
    for (const key of existing.keys())
      if (!entries.has(key)) sets.push([entryKey(member, key), undefined]);
    for (const [key, value] of entries) {
      const before = existing.get(key);
      if (
        state.mode === 'replaced' ||
        before === undefined ||
        !jsonEqual(before, value)
      )
        sets.push([entryKey(member, key), value]);
    }
  }
}
