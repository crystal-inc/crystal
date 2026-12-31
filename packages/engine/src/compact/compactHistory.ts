/**
 * Document history over the compact store: each published
 * {@link DocumentChange} as store-agnostic {@link HistoryStep}s, and the
 * {@link HistoryTarget} that inverts them natively.
 *
 * Mapping (the same entity shape the Yjs store reports, so undo has the same
 * granularity): an entity is `[kind, id]` and its properties are its compact
 * properties; a collection row is the child entity `[kind, id, '<c>:item:<id>']`
 * whose properties are the row's fields, so undoing one field of a row leaves a
 * peer's edit of another field alone; a text body is `[kind, id, 'text:body']`
 * and its changes are text steps in the body document's own clock space (the
 * same `TextBodyChange` the Yjs store uses).
 *
 * Incarnations. Delete is a tombstone, so an entity's incarnation outlives its
 * removal: removing it sets the tombstone, restoring clears it and writes back
 * the properties it had when it was removed (only a re-created id can have
 * changed them since: the server refuses writes into a deleted entity). An
 * incarnation is the store's incarnation number, so a re-created id is a NEW
 * incarnation exactly as a re-created Y.Map is.
 */
import {
  decodeBase64,
  ENTITY_KINDS,
  OWNER_RULES,
  ownerOf,
  SYS_TOMBSTONE,
  TOKEN_SET_ID,
  type EntityKind,
  type EntityRef,
  type JsonValue,
} from '@repo/document-ops';
import {
  ABSENT,
  UNRESOLVED,
  type EntityInstance,
  type HistoryBatch,
  type HistoryEntityPath,
  type HistoryStep,
  type HistoryTarget,
  type HistoryValue,
  type InstanceRestore,
  type TextChange,
  type Unresolved,
} from '../history/types';
import {
  textBodyChangeOfUpdate,
  type TextBodyChange,
} from '../scene/textBodyStore';
import { TEXT_BODY } from '../scene/keys';
import { COMPACT_COLLECTIONS, nestedMemberOf, presentKey } from './nodeCodec';
import { jsonEqual } from '../utils/equality';
import {
  entityKey,
  type CompactDocument,
  type DocumentChange,
  type EntityChange,
} from './CompactDocument';

interface CompactInstance extends EntityInstance {
  readonly kind: EntityKind;
  readonly id: string;
  /** A collection row's key, for a row incarnation. */
  readonly row?: string;
  readonly incarnation: number;
  /** Properties at removal (a row: its value), restored with the incarnation. */
  readonly snapshot: ReadonlyMap<string, JsonValue> | JsonValue | null;
}

const asInstance = (
  instance: Omit<CompactInstance, '__entityInstance'>,
): CompactInstance => instance as CompactInstance;

/** The body entity segment. */
export const TEXT_BODY_SEGMENT = TEXT_BODY;

/** A collection row key (not a member's presence marker). */
function isRowKey(key: string): boolean {
  const member = nestedMemberOf(key);
  return (
    member !== null &&
    COMPACT_COLLECTIONS.has(member) &&
    key !== presentKey(member)
  );
}

/** A collection row or nested-map entry (not a member's presence marker). */
function isMemberItem(key: string): boolean {
  const member = nestedMemberOf(key);
  return member !== null && key !== presentKey(member);
}

type Entity =
  | { readonly type: 'entity'; readonly kind: EntityKind; readonly id: string }
  | { readonly type: 'body'; readonly kind: EntityKind; readonly id: string }
  | {
      readonly type: 'row';
      readonly kind: EntityKind;
      readonly id: string;
      readonly row: string;
    };

function entityOf(path: HistoryEntityPath): Entity | null {
  const [kind, id, segment] = path;
  if (!kind || !id || !(ENTITY_KINDS as readonly string[]).includes(kind))
    return null;
  const k = kind as EntityKind;
  if (path.length === 2) return { type: 'entity', kind: k, id };
  if (path.length !== 3 || segment === undefined) return null;
  if (segment === TEXT_BODY_SEGMENT) return { type: 'body', kind: k, id };
  if (isRowKey(segment)) return { type: 'row', kind: k, id, row: segment };
  return null;
}

/** Properties an entity had before `entry`'s change. */
function snapshotBefore(
  store: CompactDocument,
  entry: Pick<EntityChange, 'kind' | 'id' | 'keys'>,
): Map<string, JsonValue> {
  const snapshot = new Map<string, JsonValue>();
  store.forEachProp(entry.kind, entry.id, (key, value) => {
    if (key !== SYS_TOMBSTONE && !entry.keys.has(key)) snapshot.set(key, value);
  });
  for (const [key, before] of entry.keys)
    if (key !== SYS_TOMBSTONE && before !== undefined)
      snapshot.set(key, before);
  return snapshot;
}

const valueOrAbsent = (value: JsonValue | undefined): HistoryValue =>
  value === undefined ? ABSENT : value;

/** Steps of one row key going from `before` to `after`. */
function rowSteps(
  kind: EntityKind,
  id: string,
  row: string,
  before: JsonValue | undefined,
  after: JsonValue | undefined,
  out: HistoryStep[],
  written?: ReadonlySet<string>,
): void {
  const entity = [kind, id, row];
  if (before === undefined && after === undefined) return;
  if (before === undefined || after === undefined) {
    out.push({
      kind: 'lifecycle',
      entity,
      before:
        before === undefined
          ? null
          : asInstance({ kind, id, row, incarnation: 0, snapshot: before }),
      after:
        after === undefined
          ? null
          : asInstance({ kind, id, row, incarnation: 0, snapshot: null }),
    });
    return;
  }
  const a = before as Record<string, JsonValue>;
  const b = after as Record<string, JsonValue>;
  for (const field of new Set([...Object.keys(a), ...Object.keys(b)])) {
    // A field overwritten back to its value is still a step (as a Yjs map
    // records the key it overwrote); undo writing it back changes nothing.
    if (
      jsonEqual(a[field], b[field]) &&
      !(written?.has(field) && a[field] !== undefined)
    )
      continue;
    out.push({
      kind: 'property',
      entity,
      key: field,
      before: valueOrAbsent(a[field]),
      after: valueOrAbsent(b[field]),
    });
  }
}

/** The history steps of one published change, in write order. */
export function compactHistorySteps(
  store: CompactDocument,
  change: DocumentChange,
): HistoryStep[] {
  const steps: HistoryStep[] = [];
  const removals: HistoryStep[] = [];
  const done = new Set<string>();
  const sameIncarnation = new Map<string, boolean>();
  // A token a peer left under a deleted Set was hidden: once replaced or
  // removed it cannot go back there.
  const restorable = (entry: EntityChange): boolean => {
    if (!entry.liveBefore || entry.kind !== 'token') return entry.liveBefore;
    const setId = entry.keys.has(TOKEN_SET_ID)
      ? entry.keys.get(TOKEN_SET_ID)
      : store.get('token', entry.id, TOKEN_SET_ID);
    if (typeof setId !== 'string') return true;
    return (
      change.entities.get(entityKey('tokenSet', setId))?.liveBefore ??
      (store.isLive('tokenSet', setId) || !store.exists('tokenSet', setId))
    );
  };
  const lifecycleOf = (entry: EntityChange): void => {
    const key = entityKey(entry.kind, entry.id);
    if (done.has(key)) return;
    done.add(key);
    const live = store.isLive(entry.kind, entry.id);
    const incarnation = store.incarnationOf(entry.kind, entry.id);
    const same =
      entry.liveBefore && live && incarnation === entry.incarnationBefore;
    sameIncarnation.set(key, same);
    if (same) return;
    const liveBefore = restorable(entry);
    if (!liveBefore && !live) return;
    // A removal happened after everything else the change wrote into the
    // entity, so its step comes last: undo restores it first, then reverts
    // the rest (a body edit made just before the node went).
    (liveBefore && !live ? removals : steps).push({
      kind: 'lifecycle',
      entity: [entry.kind, entry.id],
      before: liveBefore
        ? asInstance({
            kind: entry.kind,
            id: entry.id,
            incarnation: entry.incarnationBefore,
            snapshot: snapshotBefore(store, entry),
          })
        : null,
      after: live
        ? asInstance({
            kind: entry.kind,
            id: entry.id,
            incarnation,
            snapshot: null,
          })
        : null,
    });
  };
  const property = (entry: EntityChange, key: string): void => {
    if (key === SYS_TOMBSTONE || !entry.keys.has(key)) return;
    const signature = `${entityKey(entry.kind, entry.id)}\u0001${key}`;
    if (done.has(signature)) return;
    done.add(signature);
    const before = entry.keys.get(key);
    const after = store.get(entry.kind, entry.id, key);
    if (isRowKey(key)) {
      rowSteps(
        entry.kind,
        entry.id,
        key,
        before,
        after,
        steps,
        entry.fields?.get(key),
      );
      return;
    }
    // Added and removed again inside the change: nothing for undo.
    if (before === undefined && after === undefined) return;
    // An entry edited back to what it held changes nothing undo restores.
    if (isMemberItem(key) && jsonEqual(before, after)) return;
    steps.push({
      kind: 'property',
      entity: [entry.kind, entry.id],
      key,
      before: valueOrAbsent(before),
      after: valueOrAbsent(after),
    });
  };
  for (const op of change.ops) {
    const kind: EntityKind = op.op === 'text' ? 'node' : op.kind;
    const entry = change.entities.get(entityKey(kind, op.id));
    if (!entry) continue;
    lifecycleOf(entry);
    // A body edited and then removed with its node is still reverted once
    // the node is restored (its snapshot does not hold the body).
    if (op.op === 'text') {
      if (
        !entry.liveBefore ||
        store.incarnationOf(kind, op.id) !== entry.incarnationBefore
      )
        continue;
      const bytes = decodeBase64(op.update);
      if (bytes)
        steps.push({
          kind: 'text',
          entity: [kind, op.id, TEXT_BODY_SEGMENT],
          change: textBodyChangeOfUpdate(bytes) as unknown as TextChange,
          ...(change.replacements?.has(op.id) ? { replacesBody: true } : {}),
        });
      continue;
    }
    if (!sameIncarnation.get(entityKey(kind, op.id))) continue;
    if (op.op === 'set') property(entry, op.key);
  }
  // A server change addresses entities its ops name; a rejection publishes
  // what it changed without ops of its own.
  for (const entry of change.entities.values()) {
    lifecycleOf(entry);
    if (!sameIncarnation.get(entityKey(entry.kind, entry.id))) continue;
    for (const key of entry.keys.keys()) property(entry, key);
  }
  steps.push(...removals);
  return steps;
}

export interface CompactHistoryRecorderOptions {
  readonly accepts?: (change: DocumentChange) => boolean;
  readonly onBatch: (batch: HistoryBatch, change: DocumentChange) => void;
}

/** Report every published change's steps after the scene graphs saw it. */
export function attachCompactHistoryRecorder(
  store: CompactDocument,
  options: CompactHistoryRecorderOptions,
): () => void {
  return store.subscribeAfter((change) => {
    if (options.accepts && !options.accepts(change)) return;
    options.onBatch(
      {
        origin: change.provenance.origin,
        steps: compactHistorySteps(store, change),
      },
      change,
    );
  });
}

/** The owner that `value`, a `kind`'s owner reference, names. */
const ownerNamedBy = (kind: EntityKind, value: unknown): EntityRef | null =>
  ownerOf(
    { exists: () => true, get: () => value as JsonValue | undefined },
    kind,
    '',
  );

/** A Token or Token Set as an open inversion leaves it. */
interface StagedEntity {
  live: boolean;
  /** The incarnation it was restored as; null while it is the store's own. */
  restored: {
    incarnation: number;
    props: ReadonlyMap<string, JsonValue>;
  } | null;
  /** Properties written over what that holds. */
  readonly writes: Map<string, JsonValue | undefined>;
}

interface StagedEntities {
  readonly token: Map<string, StagedEntity>;
  readonly tokenSet: Map<string, StagedEntity>;
}

/** Inverts recorded steps on a compact document. */
export class CompactHistoryTarget implements HistoryTarget {
  private readonly store: CompactDocument;

  constructor(store: CompactDocument) {
    this.store = store;
  }

  /** Owner references to an entity a later restore in the same inversion
   * brings back (see {@link writeProperty}). */
  private deferred: (() => void)[] | null = null;

  /** Tokens and Token Sets the open inversion touched. Only where they end up
   * is written: the server refuses a token under a deleted Set even between
   * two writes, and an action can pass one through Sets it adds and removes. */
  private staged: StagedEntities | null = null;

  transact(origin: object, fn: () => void): void {
    this.store.transact(origin, () => {
      const outer = this.deferred;
      const outerStaged = this.staged;
      const deferred: (() => void)[] = [];
      const staged: StagedEntities = outerStaged ?? {
        token: new Map(),
        tokenSet: new Map(),
      };
      this.deferred = deferred;
      this.staged = staged;
      try {
        fn();
      } finally {
        this.deferred = outer;
        this.staged = outerStaged;
        // History batches restores until the end of the inversion; a parent
        // restored there must be live before anything is placed under it.
        for (const write of deferred) write();
        if (!outerStaged) this.writeStaged(staged);
      }
    });
  }

  /** The staged state of a Token or Token Set; null for any other entity. */
  private stage({ kind, id }: Entity): StagedEntity | null {
    if (!this.staged || (kind !== 'token' && kind !== 'tokenSet')) return null;
    let entity = this.staged[kind].get(id);
    if (!entity) {
      entity = {
        live: this.store.isLive(kind, id),
        restored: null,
        writes: new Map(),
      };
      this.staged[kind].set(id, entity);
    }
    return entity;
  }

  /** Live Sets, then tokens, then the Sets that go: a token enters a live Set
   * and leaves a live Set. */
  private writeStaged({ token, tokenSet }: StagedEntities): void {
    for (const [id, set] of tokenSet)
      if (set.live) this.writeEntity('tokenSet', id, set);
    for (const [id, entity] of token) this.writeEntity('token', id, entity);
    for (const [id, set] of tokenSet)
      if (!set.live) this.writeEntity('tokenSet', id, set);
  }

  private writeEntity(
    kind: EntityKind,
    id: string,
    { live, restored, writes }: StagedEntity,
  ): void {
    const { store } = this;
    if (!live) {
      if (store.isLive(kind, id)) store.tombstone(kind, id);
      return;
    }
    if (restored) this.writeRestored(kind, id, restored, writes);
    for (const [key, value] of writes) store.set(kind, id, key, value);
  }

  private writeRestored(
    kind: EntityKind,
    id: string,
    { incarnation, props }: NonNullable<StagedEntity['restored']>,
    writes: StagedEntity['writes'],
  ): void {
    const { store } = this;
    const write = (key: string, value: JsonValue | undefined) => {
      if (!jsonEqual(store.get(kind, id, key), value))
        store.set(kind, id, key, value);
    };
    const live = store.isLive(kind, id);
    if (!live || store.incarnationOf(kind, id) !== incarnation) {
      if (live) store.tombstone(kind, id);
      // Relocate first, while still deleted (see `CompactSceneGraph.recreate`).
      const ownerKey = OWNER_RULES[kind]?.key;
      if (ownerKey)
        write(ownerKey, writes.get(ownerKey) ?? props.get(ownerKey));
      store.untombstone(kind, id);
      store.adoptIncarnation(kind, id, incarnation);
    }
    const stale: string[] = [];
    store.forEachProp(kind, id, (key) => {
      if (key !== SYS_TOMBSTONE && !props.has(key)) stale.push(key);
    });
    for (const key of stale) if (!writes.has(key)) write(key, undefined);
    for (const [key, value] of props) if (!writes.has(key)) write(key, value);
  }

  private row(
    entity: Entity & { type: 'row' },
  ): Record<string, JsonValue> | undefined {
    return this.store.get(entity.kind, entity.id, entity.row) as
      Record<string, JsonValue> | undefined;
  }

  readProperty(path: HistoryEntityPath, key: string): HistoryValue {
    const entity = entityOf(path);
    const staged = entity && this.stage(entity);
    if (staged) {
      if (!staged.live) return UNRESOLVED;
      if (staged.writes.has(key)) return valueOrAbsent(staged.writes.get(key));
      return valueOrAbsent(
        staged.restored
          ? staged.restored.props.get(key)
          : this.store.get(entity.kind, entity.id, key),
      );
    }
    if (
      !entity ||
      entity.type === 'body' ||
      !this.store.isLive(entity.kind, entity.id)
    )
      return UNRESOLVED;
    if (entity.type === 'row') {
      const row = this.row(entity);
      return row === undefined ? UNRESOLVED : valueOrAbsent(row[key]);
    }
    return valueOrAbsent(this.store.get(entity.kind, entity.id, key));
  }

  writeProperty(
    path: HistoryEntityPath,
    key: string,
    value: HistoryValue,
  ): void {
    const entity = entityOf(path);
    const staged = entity && this.stage(entity);
    if (staged) {
      if (staged.live)
        staged.writes.set(
          key,
          value === ABSENT ? undefined : (value as JsonValue),
        );
      return;
    }
    if (
      !entity ||
      entity.type === 'body' ||
      !this.store.isLive(entity.kind, entity.id)
    )
      return;
    if (entity.type === 'row') {
      const row = this.row(entity);
      if (row === undefined) return;
      // Deleting a field the row does not hold changes nothing (a Yjs map
      // delete of a missing key emits no event either).
      if (value === ABSENT && !(key in row)) return;
      const next: Record<string, JsonValue> = { ...row };
      if (value === ABSENT) delete next[key];
      else next[key] = value as JsonValue;
      this.store.set(entity.kind, entity.id, entity.row, next);
      return;
    }
    const incarnation = this.store.incarnationOf(entity.kind, entity.id);
    const write = () => {
      if (
        this.store.isLive(entity.kind, entity.id) &&
        this.store.incarnationOf(entity.kind, entity.id) === incarnation
      )
        this.store.set(
          entity.kind,
          entity.id,
          key,
          value === ABSENT ? undefined : (value as JsonValue),
        );
    };
    if (
      key === OWNER_RULES[entity.kind]?.key &&
      this.deferred &&
      this.ownerDeleted(entity.kind, value)
    )
      this.deferred.push(write);
    else write();
  }

  /** Does an owner reference name an owner that exists but is deleted now? */
  private ownerDeleted(kind: EntityKind, value: HistoryValue): boolean {
    const owner = ownerNamedBy(kind, value);
    return (
      owner !== null &&
      this.store.exists(owner.kind, owner.id) &&
      !this.store.isLive(owner.kind, owner.id)
    );
  }

  currentInstance(path: HistoryEntityPath): EntityInstance | null | Unresolved {
    const entity = entityOf(path);
    if (!entity || entity.type === 'body') return UNRESOLVED;
    if (entity.type === 'row') {
      if (!this.store.isLive(entity.kind, entity.id)) return UNRESOLVED;
      return this.row(entity) === undefined
        ? null
        : asInstance({
            kind: entity.kind,
            id: entity.id,
            row: entity.row,
            incarnation: 0,
            snapshot: null,
          });
    }
    const staged = this.stage(entity);
    if (!(staged?.live ?? this.store.isLive(entity.kind, entity.id)))
      return null;
    return asInstance({
      kind: entity.kind,
      id: entity.id,
      incarnation:
        staged?.restored?.incarnation ??
        this.store.incarnationOf(entity.kind, entity.id),
      snapshot: null,
    });
  }

  sameInstance(current: EntityInstance, recorded: EntityInstance): boolean {
    const a = current as CompactInstance;
    const b = recorded as CompactInstance;
    return (
      a.kind === b.kind &&
      a.id === b.id &&
      a.row === b.row &&
      a.incarnation === b.incarnation
    );
  }

  removeInstance(path: HistoryEntityPath): void {
    const entity = entityOf(path);
    const staged = entity && this.stage(entity);
    if (staged) {
      staged.live = false;
      return;
    }
    if (
      !entity ||
      entity.type === 'body' ||
      !this.store.isLive(entity.kind, entity.id)
    )
      return;
    if (entity.type === 'row')
      this.store.set(entity.kind, entity.id, entity.row, undefined);
    else this.store.tombstone(entity.kind, entity.id);
  }

  restoreInstances(restores: readonly InstanceRestore[]): boolean {
    let changed = false;
    for (const { entity: path, instance } of parentsFirst(restores)) {
      const entity = entityOf(path);
      const recorded = instance as CompactInstance;
      if (
        !entity ||
        entity.type === 'body' ||
        !this.store.exists(entity.kind, entity.id)
      )
        continue;
      if (entity.type === 'row') {
        if (
          !this.store.isLive(entity.kind, entity.id) ||
          this.row(entity) !== undefined
        )
          continue;
        this.store.set(
          entity.kind,
          entity.id,
          entity.row,
          recorded.snapshot as JsonValue,
        );
        changed = true;
        continue;
      }
      const snapshot = recorded.snapshot as ReadonlyMap<
        string,
        JsonValue
      > | null;
      const staged = this.stage(entity);
      if (staged) {
        if (staged.live) continue;
        staged.live = true;
        staged.restored = {
          incarnation: recorded.incarnation,
          props:
            snapshot ??
            snapshotBefore(this.store, { ...entity, keys: new Map() }),
        };
        staged.writes.clear();
        changed = true;
        continue;
      }
      if (this.store.isLive(entity.kind, entity.id)) continue;
      // Relocate first, while still deleted (see `CompactSceneGraph.recreate`).
      const ownerKey = OWNER_RULES[entity.kind]?.key;
      const owner = ownerKey && snapshot?.get(ownerKey);
      if (
        ownerKey &&
        owner !== undefined &&
        !jsonEqual(owner, this.store.get(entity.kind, entity.id, ownerKey))
      )
        this.store.set(entity.kind, entity.id, ownerKey, owner);
      this.store.untombstone(entity.kind, entity.id);
      this.store.adoptIncarnation(entity.kind, entity.id, recorded.incarnation);
      changed = true;
      if (!snapshot) continue;
      const stale: string[] = [];
      this.store.forEachProp(entity.kind, entity.id, (key, value) => {
        if (key === SYS_TOMBSTONE) return;
        const kept = snapshot.get(key);
        if (kept === undefined) stale.push(key);
        else if (!jsonEqual(kept, value))
          this.store.set(entity.kind, entity.id, key, kept);
      });
      for (const key of stale)
        this.store.set(entity.kind, entity.id, key, undefined);
      for (const [key, value] of snapshot)
        if (this.store.get(entity.kind, entity.id, key) === undefined)
          this.store.set(entity.kind, entity.id, key, value);
    }
    return changed;
  }

  revertText(path: HistoryEntityPath, change: TextChange): boolean {
    const entity = entityOf(path);
    if (
      entity?.type !== 'body' ||
      entity.kind !== 'node' ||
      !this.store.isLive('node', entity.id)
    )
      return false;
    return this.store.bodies.revert(
      entity.id,
      change as unknown as TextBodyChange,
    );
  }

  textChangeIsLive(path: HistoryEntityPath, change: TextChange): boolean {
    const entity = entityOf(path);
    if (
      entity?.type !== 'body' ||
      entity.kind !== 'node' ||
      !this.store.exists('node', entity.id)
    )
      return false;
    return this.store.bodies.changeIsLive(
      entity.id,
      change as unknown as TextBodyChange,
    );
  }
}

/**
 * Restores ordered so an entity comes after the owner it is restored under
 * (the server restores only under a live owner). History hands them over in
 * inversion order, which is not always that (coalesced entries).
 */
function parentsFirst(restores: readonly InstanceRestore[]): InstanceRestore[] {
  if (restores.length < 2) return [...restores];
  const byKey = new Map<string, InstanceRestore>();
  for (const restore of restores)
    byKey.set(restore.entity.join('\u0001'), restore);
  const ownerKeyOf = (restore: InstanceRestore): string | null => {
    const instance = restore.instance as CompactInstance;
    if (restore.entity.length !== 2)
      return `${restore.entity[0]}\u0001${restore.entity[1]}`;
    const snapshot =
      instance.snapshot instanceof Map ? instance.snapshot : null;
    const rule = OWNER_RULES[instance.kind];
    const owner = rule && ownerNamedBy(instance.kind, snapshot?.get(rule.key));
    return owner && `${owner.kind}\u0001${owner.id}`;
  };
  const ordered: InstanceRestore[] = [];
  const placed = new Set<string>();
  const visit = (restore: InstanceRestore, depth: number): void => {
    const key = restore.entity.join('\u0001');
    if (placed.has(key)) return;
    placed.add(key);
    const owner = ownerKeyOf(restore);
    const parent = owner === null ? undefined : byKey.get(owner);
    if (parent && depth < restores.length) visit(parent, depth + 1);
    ordered.push(restore);
  };
  for (const restore of restores) visit(restore, 0);
  return ordered;
}
