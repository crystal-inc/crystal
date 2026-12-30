import * as Y from 'yjs';
import {
  displacedWriteOf,
  noteDisplacedWrite,
  noteRestoredWrite,
} from './restoredPropertyLineage';
import { TRANSFORM_SCALAR_KEYS } from '../scene/keys';
import {
  ABSENT,
  UNRESOLVED,
  type EntityInstance,
  type HistoryBatch,
  type HistoryEntityPath,
  type HistoryRetention,
  type HistoryStep,
  type HistoryTarget,
  type HistoryValue,
  type InstanceRestore,
  type TextChange,
  type Unresolved,
} from '../history/types';
import {
  isTextBodyCarrier,
  mergeTextBodyChanges,
  textBodyChangeOfUpdate,
  textBodyStoreFor,
  type TextBodyCarrier,
} from '../scene/textBodyStore';

/**
 * The Yjs side of document history: turns a committed Yjs transaction into
 * store-agnostic {@link HistoryStep}s, and inverts those steps on a Yjs
 * document.
 *
 * Mapping. Every `Y.Map` under a root is an entity and every primitive key in
 * it a property. A key holding a nested Y type names a child entity
 * (`[...path, key]`); a `Y.Array` of row maps holds child entities named by
 * the row's `referenceId` (`'#' + id`). An XML or text type is a text body:
 * its own changes are text steps, never properties.
 *
 * What is read. Only the transaction's own bookkeeping (`changed`,
 * `beforeState`, `deleteSet`) and the items of the changed types, before
 * the deleted items are garbage collected (`afterTransaction` runs before
 * collection). A value deleted in the transaction is read from its item.
 *
 * Incarnations. A container's incarnation is its Yjs item. Restoring one is a
 * Yjs redo of exactly that item and the items deleted with it, so the
 * restored entity is the original one: every later item that pointed into
 * it, a text change above all, still finds it. This is the shared-document
 * stand-in for clearing a tombstone, which is what the compact store does.
 *
 * This module, like `yjsTransactions.ts`, reads Yjs internals; it is one of
 * the places that go away with the compact property store.
 */

/** Root name → root type. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Yjs type variance.
export type YjsHistoryRoots = ReadonlyMap<string, Y.AbstractType<any>>;

interface YjsInstance extends EntityInstance {
  readonly item: Y.Item;
  /** The deletions of the transaction that removed this incarnation; `null`
   * for an incarnation recorded as created. */
  readonly deletions: DeleteSet | null;
  /** That transaction's insertions: an item it both created and deleted
   * never existed outside it and is not restored. */
  readonly insertions: DeleteSet | null;
}

/** What a transaction that removed something deleted and created. */
interface Removal {
  readonly deletions: DeleteSet;
  readonly insertions: DeleteSet;
}

interface YjsTextChange extends TextChange {
  readonly insertions: DeleteSet;
  readonly deletions: DeleteSet;
}

/** A key that holds a nested entity reads as this, which no recorded
 * property value equals. */
const NESTED_ENTITY = Object.freeze({ nestedEntity: true });

const ROW_IDENTITY_KEY = 'referenceId';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Yjs type variance.
type AnyType = Y.AbstractType<any>;
type DeleteSet = ReturnType<typeof Y.createDeleteSet>;
interface DeleteRange {
  clock: number;
  len: number;
}

function asInstance(
  item: Y.Item,
  removal: { deletions: DeleteSet; insertions: DeleteSet } | null,
): YjsInstance {
  return {
    item,
    deletions: removal?.deletions ?? null,
    insertions: removal?.insertions ?? null,
  } as unknown as YjsInstance;
}

function isBodyType(type: AnyType): boolean {
  return (
    type instanceof Y.XmlFragment ||
    type instanceof Y.Text ||
    type instanceof Y.XmlHook
  );
}

function typeOf(item: Y.Item): AnyType | null {
  return item.content instanceof Y.ContentType
    ? (item.content.type as AnyType)
    : null;
}

/** The value an item holds, read even after deletion (before collection). */
function itemValue(item: Y.Item): unknown {
  const content = item.content.getContent();
  return content[content.length - 1];
}

function createdIn(item: Y.Item, transaction: Y.Transaction): boolean {
  return item.id.clock >= (transaction.beforeState.get(item.id.client) ?? 0);
}

function deletedIn(item: Y.Item, transaction: Y.Transaction): boolean {
  return item.deleted && Y.isDeleted(transaction.deleteSet, item.id);
}

/** The item that held `key` when the transaction began, or `null`. */
function itemBefore(
  latest: Y.Item | undefined,
  transaction: Y.Transaction,
): Y.Item | null {
  let item: Y.Item | null = latest ?? null;
  while (item !== null && createdIn(item, transaction)) item = item.left;
  if (item === null) return null;
  return !item.deleted || deletedIn(item, transaction) ? item : null;
}

function rowSegment(row: AnyType): string {
  const item = row._item!;
  if (row instanceof Y.Map) {
    const idItem = row._map.get(ROW_IDENTITY_KEY);
    const id = idItem ? itemValue(idItem) : undefined;
    if (typeof id === 'string') return `#${id}`;
  }
  return `@${item.id.client}:${item.id.clock}`;
}

/** Segment naming `type` inside its parent. */
function segmentOf(type: AnyType): string {
  const item = type._item!;
  return item.parentSub ?? rowSegment(type);
}

type Location =
  | { readonly kind: 'entity'; readonly path: HistoryEntityPath }
  | { readonly kind: 'body'; readonly path: HistoryEntityPath };

function locate(
  type: AnyType,
  rootNames: ReadonlyMap<AnyType, string>,
): Location | null {
  const chain: AnyType[] = [];
  let current: AnyType = type;
  while (current._item !== null) {
    chain.push(current);
    const parent = current._item.parent;
    if (!(parent instanceof Y.AbstractType)) return null;
    current = parent as AnyType;
  }
  const rootName = rootNames.get(current);
  if (rootName === undefined) return null;
  const path: string[] = [rootName];
  for (let index = chain.length - 1; index >= 0; index -= 1) {
    const element = chain[index]!;
    path.push(segmentOf(element));
    if (isBodyType(element)) return { kind: 'body', path };
  }
  return isBodyType(current)
    ? { kind: 'body', path }
    : { kind: 'entity', path };
}

function insertionsOf(transaction: Y.Transaction): DeleteSet {
  const insertions = Y.createDeleteSet();
  transaction.afterState.forEach((endClock, client) => {
    const startClock = transaction.beforeState.get(client) ?? 0;
    if (endClock > startClock)
      insertions.clients.set(client, [
        { clock: startClock, len: endClock - startClock } as never,
      ]);
  });
  return insertions;
}

/** A private copy: Yjs merges delete sets by mutating their ranges, and a
 * transaction's set is shared with every undo manager that captured it. */
export function copyDeleteSet(ds: DeleteSet): DeleteSet {
  const copy = Y.createDeleteSet();
  ds.clients.forEach((ranges: unknown, client: number) => {
    copy.clients.set(
      client,
      (ranges as DeleteRange[]).map(
        ({ clock, len }) => ({ clock, len }) as never,
      ),
    );
  });
  return copy;
}

/**
 * `ds` without the ranges of `minus`. Items deleted and created in one
 * transaction can be merged with their neighbours into a single item, so
 * this must be computed on ranges; iterating the result splits items at its
 * boundaries.
 */
function subtractDeleteSet(ds: DeleteSet, minus: DeleteSet): DeleteSet {
  const result = Y.createDeleteSet();
  ds.clients.forEach((ranges: unknown, client: number) => {
    const removed = ((minus.clients.get(client) ?? []) as DeleteRange[])
      .slice()
      .sort((a, b) => a.clock - b.clock);
    const out: DeleteRange[] = [];
    for (const range of (ranges as DeleteRange[])
      .slice()
      .sort((a, b) => a.clock - b.clock)) {
      let start = range.clock;
      const end = range.clock + range.len;
      for (const cut of removed) {
        const cutEnd = cut.clock + cut.len;
        if (cutEnd <= start || cut.clock >= end) continue;
        if (cut.clock > start)
          out.push({ clock: start, len: cut.clock - start });
        start = Math.max(start, cutEnd);
        if (start >= end) break;
      }
      if (start < end) out.push({ clock: start, len: end - start });
    }
    if (out.length > 0) result.clients.set(client, out as never);
  });
  return result;
}

function mergeCopies(a: DeleteSet, b: DeleteSet): DeleteSet {
  return Y.mergeDeleteSets([copyDeleteSet(a), copyDeleteSet(b)]);
}

/** Merge two consecutive text changes of one body. */
export function mergeYjsTextChanges(
  first: TextChange,
  second: TextChange,
): TextChange {
  const a = first as YjsTextChange;
  const b = second as YjsTextChange;
  return {
    insertions: mergeCopies(a.insertions, b.insertions),
    deletions: mergeCopies(a.deletions, b.deletions),
  } as unknown as TextChange;
}

/** The body change of the entries a transaction appended to a carrier. */
function carrierChangeIn(
  carrier: TextBodyCarrier,
  transaction: Y.Transaction,
): TextChange | null {
  const changes = [];
  for (let item = carrier._start; item !== null; item = item.right) {
    if (item.deleted || !createdIn(item, transaction)) continue;
    for (const entry of item.content.getContent())
      if (entry instanceof Uint8Array)
        changes.push(textBodyChangeOfUpdate(entry));
  }
  if (changes.length === 0) return null;
  return (changes.length === 1
    ? changes[0]
    : mergeTextBodyChanges(changes)) as unknown as TextChange;
}

function pushValueSteps(
  steps: HistoryStep[],
  entity: HistoryEntityPath,
  key: string,
  before: Y.Item | null,
  after: Y.Item | null,
  removal: () => Removal,
): void {
  const beforeType = before ? typeOf(before) : null;
  const afterType = after ? typeOf(after) : null;
  const beforeValue = before && !beforeType ? itemValue(before) : ABSENT;
  const afterValue = after && !afterType ? itemValue(after) : ABSENT;
  if (!beforeType && !afterType) {
    steps.push({
      kind: 'property',
      entity,
      key,
      before: beforeValue,
      after: afterValue,
    });
    return;
  }
  // A key that swaps a plain value for a nested entity (or back) is a
  // property change and a lifecycle change, ordered so either inverts cleanly.
  if (beforeValue !== ABSENT)
    steps.push({
      kind: 'property',
      entity,
      key,
      before: beforeValue,
      after: ABSENT,
    });
  steps.push({
    kind: 'lifecycle',
    entity: [...entity, key],
    before: beforeType ? asInstance(before!, removal()) : null,
    after: afterType ? asInstance(after!, null) : null,
  });
  if (afterValue !== ABSENT)
    steps.push({
      kind: 'property',
      entity,
      key,
      before: ABSENT,
      after: afterValue,
    });
}

function pushListSteps(
  steps: HistoryStep[],
  list: AnyType,
  entity: HistoryEntityPath,
  transaction: Y.Transaction,
  removal: () => Removal,
): void {
  for (let item = list._start; item !== null; item = item.right) {
    const row = typeOf(item);
    if (!row) continue;
    const created = createdIn(item, transaction);
    if (created && !item.deleted) {
      steps.push({
        kind: 'lifecycle',
        entity: [...entity, rowSegment(row)],
        before: null,
        after: asInstance(item, null),
      });
    } else if (!created && deletedIn(item, transaction)) {
      steps.push({
        kind: 'lifecycle',
        entity: [...entity, rowSegment(row)],
        before: asInstance(item, removal()),
        after: null,
      });
    }
  }
}

/**
 * The steps one committed transaction made under `roots`. Must run in the
 * transaction's `afterTransaction` handler (deleted content is still
 * readable there).
 */
export function captureYjsTransaction(
  transaction: Y.Transaction,
  rootNames: ReadonlyMap<AnyType, string>,
  /** Only these map properties are captured (nothing else) when given. */
  keepProperty?: (entity: HistoryEntityPath, key: string) => boolean,
): HistoryStep[] {
  const steps: HistoryStep[] = [];
  let removalRecord: Removal | null = null;
  const removal = () =>
    (removalRecord ??= {
      deletions: copyDeleteSet(transaction.deleteSet),
      insertions: insertionsOf(transaction),
    });
  const bodies = new Map<string, HistoryEntityPath>();
  for (const [changed, keys] of transaction.changed) {
    const type = changed as AnyType;
    // A type deleted later in the transaction is reported once, as the
    // removal of its own incarnation by its parent.
    if (type._item?.deleted) continue;
    const location = locate(type, rootNames);
    if (location === null) continue;
    if (keepProperty && (location.kind === 'body' || !(type instanceof Y.Map)))
      continue;
    if (location.kind === 'body') {
      bodies.set(location.path.join('\u0001'), location.path);
      continue;
    }
    if (type instanceof Y.Map) {
      for (const key of keys) {
        if (key === null || (keepProperty && !keepProperty(location.path, key)))
          continue;
        const latest = type._map.get(key);
        const after = latest && !latest.deleted ? latest : null;
        const before = itemBefore(latest, transaction);
        if (before === after) continue;
        if (before && after && TRANSFORM_SCALAR_KEYS.has(key))
          noteDisplacedWrite(transaction.doc, after, before);
        pushValueSteps(steps, location.path, key, before, after, removal);
      }
    } else if (isTextBodyCarrier(type)) {
      // A body document's update log: what was appended is one body change,
      // in the body's own clock space (`scene/textBodyStore.ts`).
      const change = carrierChangeIn(type, transaction);
      if (change) steps.push({ kind: 'text', entity: location.path, change });
    } else if (type instanceof Y.Array && keys.has(null)) {
      pushListSteps(steps, type, location.path, transaction, removal);
    }
  }
  if (bodies.size > 0) {
    const { insertions, deletions } = removal();
    const change = { insertions, deletions } as unknown as TextChange;
    for (const path of bodies.values())
      steps.push({ kind: 'text', entity: path, change });
  }
  return steps;
}

/**
 * Visit, without splitting anything, every struct that overlaps `ds`. Reads
 * the store as it is now: a struct merged since `ds` was recorded may extend
 * past its ranges (callers that must not over-reach check containment).
 */
function forEachStructIn(
  store: Y.Doc['store'],
  ds: DeleteSet,
  visit: (struct: Y.Item | Y.GC, start: number, end: number) => boolean | void,
): boolean {
  for (const [client, ranges] of ds.clients as Map<number, DeleteRange[]>) {
    const structs = store.clients.get(client) as
      Array<Y.Item | Y.GC> | undefined;
    if (!structs || structs.length === 0) continue;
    const last = structs[structs.length - 1]!;
    const limit = last.id.clock + last.length;
    for (const range of ranges) {
      if (range.clock >= limit) continue;
      const end = range.clock + range.len;
      let index = Y.findIndexSS(structs as never, range.clock);
      for (; index < structs.length; index += 1) {
        const struct = structs[index]!;
        if (struct.id.clock >= end) break;
        if (visit(struct, range.clock, end) === true) return true;
      }
    }
  }
  return false;
}

/**
 * Keeps the content a recorded transaction deleted from garbage collection,
 * for as long as history holds that transaction's batch, so a later undo can
 * still bring it back (a removed incarnation, deleted text).
 *
 * Every deleted item belongs to exactly one transaction, so the items a
 * retention marks are its own and released with it. Yjs also collects a
 * kept item together with a deleted ancestor (a gc'd type takes its children
 * with it), so the live ancestors of what was deleted are kept too: counted,
 * because several retentions may lean on the same ancestor, and one of them
 * may later be deleted by a transaction whose retention is released first.
 * Released content is collected at once (outside any transaction), which is
 * what bounds memory: unmarking alone would leave it in the store until the
 * document is reloaded.
 */
class YjsDeletionRetainer {
  private readonly ancestorRefs = new WeakMap<Y.Item, number>();
  private readonly ydoc: Y.Doc;
  private readonly roots: ReadonlySet<AnyType>;
  private pendingCollection: DeleteSet[] = [];
  private collectionScheduled = false;
  private destroyed = false;

  constructor(ydoc: Y.Doc, roots: readonly AnyType[]) {
    this.ydoc = ydoc;
    this.roots = new Set(roots);
  }

  retain(transaction: Y.Transaction): HistoryRetention | undefined {
    if (transaction.deleteSet.clients.size === 0) return undefined;
    const under = new Map<AnyType, boolean>();
    const isUnderRoots = (type: AnyType): boolean => {
      const known = under.get(type);
      if (known !== undefined) return known;
      const parentItem = type._item;
      const answer =
        parentItem === null
          ? this.roots.has(type)
          : parentItem.parent instanceof Y.AbstractType &&
            isUnderRoots(parentItem.parent as AnyType);
      under.set(type, answer);
      return answer;
    };
    const inBody = new Map<AnyType, boolean>();
    const isInBody = (type: AnyType): boolean => {
      const known = inBody.get(type);
      if (known !== undefined) return known;
      const parentItem = type._item;
      const answer =
        isBodyType(type) ||
        (parentItem !== null &&
          parentItem.parent instanceof Y.AbstractType &&
          isInBody(parentItem.parent as AnyType));
      inBody.set(type, answer);
      return answer;
    };
    const own: Array<{ client: number; clock: number; len: number }> = [];
    const ancestors = new Set<Y.Item>();
    Y.iterateDeletedStructs(transaction, transaction.deleteSet, (struct) => {
      if (!(struct instanceof Y.Item)) return;
      if (!(struct.parent instanceof Y.AbstractType)) return;
      const parent = struct.parent as AnyType;
      if (!isUnderRoots(parent)) return;
      // What an undo can bring back: a removed entity, anything removed with
      // its container, and deleted text. A value overwritten in a live map
      // is restored from the recorded step, never from its item.
      const parentItem = parent._item;
      if (
        !(struct.content instanceof Y.ContentType) &&
        !(
          parentItem !== null &&
          Y.isDeleted(transaction.deleteSet, parentItem.id)
        ) &&
        !isInBody(parent)
      )
        return;
      struct.keep = true;
      const previous = own[own.length - 1];
      if (
        previous &&
        previous.client === struct.id.client &&
        previous.clock + previous.len === struct.id.clock
      )
        previous.len += struct.length;
      else
        own.push({
          client: struct.id.client,
          clock: struct.id.clock,
          len: struct.length,
        });
      // Live ancestors: an ancestor deleted here is itself one of ours.
      let ancestor: Y.Item | null = parentItem;
      while (
        ancestor !== null &&
        !ancestors.has(ancestor) &&
        !(ancestor.deleted && Y.isDeleted(transaction.deleteSet, ancestor.id))
      ) {
        ancestors.add(ancestor);
        ancestor =
          ancestor.parent instanceof Y.AbstractType
            ? ancestor.parent._item
            : null;
      }
    });
    if (own.length === 0) return undefined;
    for (const ancestor of ancestors) {
      this.ancestorRefs.set(
        ancestor,
        (this.ancestorRefs.get(ancestor) ?? 0) + 1,
      );
      ancestor.keep = true;
    }
    const deletions = Y.createDeleteSet();
    for (const { client, clock, len } of own) {
      let list = deletions.clients.get(client) as DeleteRange[] | undefined;
      if (!list) deletions.clients.set(client, (list = []) as never);
      list.push({ clock, len });
    }
    for (const list of deletions.clients.values() as Iterable<DeleteRange[]>)
      list.sort((a, b) => a.clock - b.clock);
    let released = false;
    return {
      release: () => {
        if (released) return;
        released = true;
        this.release(deletions, ancestors);
      },
    };
  }

  private release(deletions: DeleteSet, ancestors: ReadonlySet<Y.Item>): void {
    if (this.destroyed) return;
    forEachStructIn(this.ydoc.store, deletions, (struct, start, end) => {
      // A struct merged with a neighbour another retention still owns stays.
      if (
        struct instanceof Y.Item &&
        struct.id.clock >= start &&
        struct.id.clock + struct.length <= end &&
        !((this.ancestorRefs.get(struct) ?? 0) > 0)
      )
        struct.keep = false;
    });
    for (const ancestor of ancestors) {
      const count = (this.ancestorRefs.get(ancestor) ?? 1) - 1;
      if (count > 0) {
        this.ancestorRefs.set(ancestor, count);
        continue;
      }
      this.ancestorRefs.delete(ancestor);
      // Deleted since: it is some other retention's own item (or nobody's).
      if (!ancestor.deleted) ancestor.keep = false;
    }
    if (!this.ydoc.gc) return;
    this.pendingCollection.push(deletions);
    this.scheduleCollection();
  }

  /** Collect released content, never while a transaction is running. */
  private scheduleCollection(): void {
    if (this.collectionScheduled) return;
    const run = () => {
      this.collectionScheduled = false;
      if (this.destroyed) return;
      const pending = this.pendingCollection;
      this.pendingCollection = [];
      // Collect, without Yjs's merge pass: merging splices the store array
      // once per merged run, which is quadratic over a large subtree (45 s
      // for 10k nodes, measured). Unmerged collected structs cost a few
      // bytes each; the content they held is what is released.
      const store = this.ydoc.store;
      const filter = this.ydoc.gcFilter;
      for (const deletions of pending)
        forEachStructIn(store, deletions, (struct, start, end) => {
          if (
            struct instanceof Y.Item &&
            struct.deleted &&
            !struct.keep &&
            struct.id.clock >= start &&
            struct.id.clock + struct.length <= end &&
            filter(struct)
          )
            struct.gc(store, false);
        });
      collectionEvents(this.ydoc).emit(COLLECTED, []);
    };
    if (
      (this.ydoc as unknown as { _transaction: unknown })._transaction === null
    ) {
      run();
      return;
    }
    this.collectionScheduled = true;
    this.ydoc.once('afterAllTransactions', run);
  }

  destroy(): void {
    this.destroyed = true;
    this.pendingCollection = [];
  }
}

const COLLECTED = 'history-collected';
const collectionEvents = (ydoc: Y.Doc) =>
  ydoc as unknown as Record<
    'on' | 'off',
    (name: typeof COLLECTED, listener: () => void) => void
  > & { emit(name: typeof COLLECTED, args: []): void };

/**
 * Called each time content that history let go of was collected. No transaction
 * reports that: the document says the same, but deleted structs encode to other
 * bytes, so whoever keeps such bytes listens here. Returns the detach function.
 */
export function onHistoryCollected(
  ydoc: Y.Doc,
  listener: () => void,
): () => void {
  const events = collectionEvents(ydoc);
  events.on(COLLECTED, listener);
  return () => events.off(COLLECTED, listener);
}

export interface YjsHistoryRecorderOptions {
  readonly roots: YjsHistoryRoots;
  /** Cheap per-transaction filter, consulted before anything is read. */
  readonly accepts: (transaction: Y.Transaction) => boolean;
  readonly onBatch: (batch: HistoryBatch, transaction: Y.Transaction) => void;
  /**
   * Capture only the map properties this keeps (null: everything), so a
   * transaction history barely follows is not decoded whole.
   */
  readonly keepProperty?: (
    transaction: Y.Transaction,
  ) => ((entity: HistoryEntityPath, key: string) => boolean) | null;
  /**
   * Keep what `transaction` deleted from garbage collection so a recorded
   * removal can still be restored; the batch then carries the
   * {@link HistoryRetention} to release once history no longer needs it.
   */
  readonly retainDeletions?: (transaction: Y.Transaction) => boolean;
  /**
   * A failure while capturing. Without a handler it propagates into the
   * writer's transaction.
   */
  readonly onError?: (error: unknown) => void;
}

/** Report every accepted transaction's steps (possibly none); returns the
 * detach function. */
export function attachYjsHistoryRecorder(
  ydoc: Y.Doc,
  options: YjsHistoryRecorderOptions,
): () => void {
  const rootNames = new Map<AnyType, string>();
  for (const [name, type] of options.roots) rootNames.set(type, name);
  const retainer = new YjsDeletionRetainer(ydoc, [...options.roots.values()]);
  const record = (transaction: Y.Transaction) => {
    if (!options.accepts(transaction)) return;
    const steps = captureYjsTransaction(
      transaction,
      rootNames,
      options.keepProperty?.(transaction) ?? undefined,
    );
    const retention = options.retainDeletions?.(transaction)
      ? retainer.retain(transaction)
      : undefined;
    options.onBatch(
      retention
        ? { origin: transaction.origin, steps, retention }
        : { origin: transaction.origin, steps },
      transaction,
    );
  };
  const handler = (transaction: Y.Transaction) => {
    if (!options.onError) {
      record(transaction);
      return;
    }
    try {
      record(transaction);
    } catch (error) {
      options.onError(error);
    }
  };
  ydoc.on('afterTransaction', handler);
  return () => {
    ydoc.off('afterTransaction', handler);
    retainer.destroy();
  };
}

/** Deletions minus insertions of one removal, computed once per removal. */
const removedOnlyCache = new WeakMap<DeleteSet, DeleteSet>();
function removedOnly(deletions: DeleteSet, insertions: DeleteSet): DeleteSet {
  let result = removedOnlyCache.get(deletions);
  if (!result) {
    result = subtractDeleteSet(deletions, insertions);
    removedOnlyCache.set(deletions, result);
  }
  return result;
}

/** Inverts recorded steps on a Yjs document. */
export class YjsHistoryTarget implements HistoryTarget {
  private readonly ydoc: Y.Doc;
  private readonly roots: YjsHistoryRoots;
  private readonly rootList: AnyType[];
  private transaction: Y.Transaction | null = null;
  /**
   * The entity resolved last in the open transaction. A property is read,
   * then written, and one entity's properties follow each other under the
   * same path array. Only plain writes into this very entity keep it: every
   * other operation resolves another path or forgets it.
   */
  private lastResolved: {
    readonly path: HistoryEntityPath;
    readonly type: AnyType | null;
  } | null = null;

  constructor(ydoc: Y.Doc, roots: YjsHistoryRoots) {
    this.ydoc = ydoc;
    this.roots = roots;
    this.rootList = [...roots.values()];
  }

  transact(origin: object, fn: () => void): void {
    this.ydoc.transact((transaction) => {
      const previous = this.transaction;
      this.transaction = transaction;
      this.lastResolved = null;
      try {
        fn();
      } finally {
        this.transaction = previous;
        this.lastResolved = null;
      }
    }, origin);
  }

  private resolve(path: HistoryEntityPath): AnyType | null {
    if (this.lastResolved?.path === path) return this.lastResolved.type;
    const type = this.walk(path);
    if (this.transaction !== null) this.lastResolved = { path, type };
    return type;
  }

  private walk(path: HistoryEntityPath): AnyType | null {
    let current: AnyType | undefined = this.roots.get(path[0]!);
    for (let index = 1; current && index < path.length; index += 1) {
      current = this.child(current, path[index]!)?.type;
    }
    return current ?? null;
  }

  private child(
    parent: AnyType,
    segment: string,
  ): { item: Y.Item; type: AnyType } | undefined {
    if (parent instanceof Y.Map) {
      const item = parent._map.get(segment);
      if (!item || item.deleted) return undefined;
      const type = typeOf(item);
      return type ? { item, type } : undefined;
    }
    if (parent instanceof Y.Array) {
      for (let item = parent._start; item !== null; item = item.right) {
        if (item.deleted) continue;
        const type = typeOf(item);
        if (type && rowSegment(type) === segment) return { item, type };
      }
    }
    return undefined;
  }

  readProperty(entity: HistoryEntityPath, key: string): HistoryValue {
    const map = this.resolve(entity);
    if (!(map instanceof Y.Map)) return UNRESOLVED;
    if (!map.has(key)) return ABSENT;
    const value = map.get(key);
    return value instanceof Y.AbstractType ? NESTED_ENTITY : value;
  }

  writeProperty(
    entity: HistoryEntityPath,
    key: string,
    value: HistoryValue,
  ): void {
    const map = this.resolve(entity);
    if (!(map instanceof Y.Map)) return;
    // The row's own segment changes with its identity.
    if (key === ROW_IDENTITY_KEY) this.lastResolved = null;
    if (value === ABSENT) {
      map.delete(key);
      return;
    }
    // Undoing a write puts back the value that write displaced: link the
    // restoring write to the displaced one (see restoredPropertyLineage).
    const original = TRANSFORM_SCALAR_KEYS.has(key)
      ? displacedWriteOf(this.ydoc, map._map.get(key))
      : undefined;
    map.set(key, value);
    const restoring = map._map.get(key);
    if (original && restoring)
      noteRestoredWrite(this.ydoc, restoring, original);
  }

  currentInstance(
    entity: HistoryEntityPath,
  ): EntityInstance | null | Unresolved {
    const parent = this.resolve(entity.slice(0, -1));
    if (parent === null) return UNRESOLVED;
    const found = this.child(parent, entity[entity.length - 1]!);
    return found ? asInstance(found.item, null) : null;
  }

  sameInstance(current: EntityInstance, recorded: EntityInstance): boolean {
    const target = (current as YjsInstance).item;
    let item: Y.Item | Y.GC = (recorded as YjsInstance).item;
    while (item instanceof Y.Item && item.redone !== null) {
      item = Y.getItem(this.ydoc.store, item.redone);
    }
    return item === target;
  }

  removeInstance(entity: HistoryEntityPath): void {
    const parent = this.resolve(entity.slice(0, -1));
    this.lastResolved = null;
    if (parent === null) return;
    const segment = entity[entity.length - 1]!;
    if (parent instanceof Y.Map) {
      parent.delete(segment);
      return;
    }
    if (parent instanceof Y.Array) {
      let index = 0;
      for (let item = parent._start; item !== null; item = item.right) {
        if (item.deleted || !item.countable) continue;
        const type = typeOf(item);
        if (type && rowSegment(type) === segment) {
          parent.delete(index, 1);
          return;
        }
        index += item.length;
      }
    }
  }

  restoreInstances(restores: readonly InstanceRestore[]): boolean {
    const transaction = this.transaction;
    this.lastResolved = null;
    if (!transaction || restores.length === 0) return false;
    const wanted = new Set<Y.Item>();
    const sources = new Set<DeleteSet>();
    for (const { instance } of restores) {
      const { item, deletions, insertions } = instance as YjsInstance;
      // Already brought back once: its newer incarnation is what a later
      // step refers to, and it was not removed by this set of deletions.
      if (item.redone !== null || !item.deleted || !deletions || !insertions)
        continue;
      wanted.add(item);
      sources.add(removedOnly(deletions, insertions));
    }
    if (wanted.size === 0) return false;
    const memo = new Map<Y.Item, boolean>();
    const inWanted = (item: Y.Item): boolean => {
      const path: Y.Item[] = [];
      let current: Y.Item | null = item;
      let answer = false;
      while (current !== null) {
        const known = memo.get(current);
        if (known !== undefined) {
          answer = known;
          break;
        }
        if (wanted.has(current)) {
          answer = true;
          break;
        }
        path.push(current);
        const parent: unknown = current.parent;
        current = parent instanceof Y.AbstractType ? parent._item : null;
      }
      for (const visited of path) memo.set(visited, answer);
      return answer;
    };
    const ranges = new Map<number, Array<{ clock: number; len: number }>>();
    for (const source of sources) {
      Y.iterateDeletedStructs(transaction, source, (struct) => {
        if (!(struct instanceof Y.Item) || !inWanted(struct)) return;
        let list = ranges.get(struct.id.client);
        if (!list) ranges.set(struct.id.client, (list = []));
        list.push({ clock: struct.id.clock, len: struct.length });
      });
    }
    const deletions = Y.createDeleteSet();
    for (const [client, list] of ranges) {
      list.sort((a, b) => a.clock - b.clock);
      deletions.clients.set(client, list as never);
    }
    return this.undoWith(this.rootList, deletions, Y.createDeleteSet(), true);
  }

  revertText(entity: HistoryEntityPath, change: TextChange): boolean {
    const body = this.resolve(entity);
    this.lastResolved = null;
    if (body === null) return false;
    if (isTextBodyCarrier(body))
      return textBodyStoreFor(this.ydoc).revert(body, change as YjsTextChange);
    const { insertions, deletions } = change as YjsTextChange;
    return this.undoWith([body], deletions, insertions, false);
  }

  textChangeIsLive(entity: HistoryEntityPath, change: TextChange): boolean {
    const body = this.resolve(entity);
    if (body === null) return false;
    if (isTextBodyCarrier(body))
      return textBodyStoreFor(this.ydoc).changeIsLive(
        body,
        change as YjsTextChange,
      );
    return forEachStructIn(
      this.ydoc.store,
      (change as YjsTextChange).insertions,
      (struct) =>
        struct instanceof Y.Item &&
        !struct.deleted &&
        Y.isParentOf(body as never, struct),
    );
  }

  /** One Yjs undo of a hand-built stack item, inside the open transaction. */
  private undoWith(
    scope: AnyType[],
    deletions: DeleteSet,
    insertions: DeleteSet,
    ignoreRemoteMapChanges: boolean,
  ): boolean {
    const manager = new Y.UndoManager(scope as never, {
      trackedOrigins: new Set(),
      captureTimeout: 0,
      ignoreRemoteMapChanges,
    });
    try {
      manager.undoStack.push({
        insertions,
        deletions,
        meta: new Map(),
      } as never);
      return manager.undo() !== null;
    } finally {
      // Never let the throwaway manager release kept items on teardown.
      manager.undoStack.length = 0;
      manager.redoStack.length = 0;
      manager.destroy();
    }
  }
}
