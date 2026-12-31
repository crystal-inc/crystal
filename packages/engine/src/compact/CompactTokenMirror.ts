/**
 * `CompactTokenMirror`: the existing `TokenStore`, unchanged, over the
 * compact document.
 *
 * Tokens are a few hundred to a few thousand small records, so the S4 client
 * keeps the TokenStore's own Yjs-shaped storage as a PRIVATE MIRROR of the
 * compact entities rather than porting its observers, shadows, caches and
 * preview stores: the mirror is projected from the effective compact state,
 * every local write the TokenStore makes to it becomes compact ops in one
 * document transaction (same origin, so history and change classification see
 * the writer), and every compact change to a token entity (a remote batch, a
 * rejection, an undo) is applied back to the mirror, diffed, so the
 * TokenStore's observers fire exactly for what changed.
 *
 * Mapping (the `@repo/api-contracts` document-ops table):
 *
 * | Mirror (TokenStore roots)        | Compact                                   |
 * | -------------------------------- | ----------------------------------------- |
 * | `tokenSets[id]` record           | `tokenSet` entity, its keys (minus `sys:id`, the legacy nested `tokens` map) |
 * | `tokens[id]` flat record         | `token` entity (owned by its `setId`)    |
 * | `themes[id]` / `themeGroups[id]` | `theme` / `themeGroup` entities          |
 * | `activeThemes[group]`            | `meta` entity `activeThemes:entry:<group>` |
 * | `tokenSetStatuses[set]`          | `meta` entity `tokenSetStatuses:entry:<set>` |
 *
 * The mirror is never sent anywhere and never persisted; the compact document
 * is the state. Porting the TokenStore onto entity reads natively is the
 * follow-up that removes it.
 */
import * as Y from 'yjs';
import type { EntityKind, JsonValue } from '@repo/document-ops';
import { SYS_TOMBSTONE, TOKEN_SET_ID } from '@repo/document-ops';
import { TokenStore } from '../tokens/TokenStore';
import { SET_TOKENS, SYS_ID, TOKENS_ROOT } from '../tokens/keys';
import { jsonEqual } from '../utils/equality';
import type { CompactDocument, DocumentChange } from './CompactDocument';
import { entryKey } from './nodeCodec';

/** The one document-settings entity. */
export const COMPACT_META_ENTITY = 'meta';

const ACTIVE_THEMES = 'activeThemes';
const SET_STATUSES = 'tokenSetStatuses';

/** Updates the mirror makes itself (never forwarded). */
const MIRROR_APPLY = Symbol('compact-token-mirror.apply');

type RecordKind = 'tokenSet' | 'token' | 'theme' | 'themeGroup';

const ROOT_OF: Readonly<Record<RecordKind, string>> = {
  tokenSet: 'tokenSets',
  token: TOKENS_ROOT,
  theme: 'themes',
  themeGroup: 'themeGroups',
};

const META_MAPS: readonly (readonly [string, string])[] = [
  [ACTIVE_THEMES, `${ACTIVE_THEMES}:entry:`],
  [SET_STATUSES, `${SET_STATUSES}:entry:`],
];

/** Record keys that are not properties. */
const SKIPPED = new Set([SYS_ID, SYS_TOMBSTONE]);

function plain(value: unknown): JsonValue | undefined {
  if (value instanceof Y.AbstractType || value instanceof Uint8Array)
    return undefined;
  return value as JsonValue;
}

export interface CompactTokenMirrorOptions {
  /** The origin the TokenStore writes with (tracked by history). */
  readonly origin?: unknown;
}

export class CompactTokenMirror {
  readonly ydoc: Y.Doc;
  readonly tokenStore: TokenStore;
  private readonly store: CompactDocument;
  private readonly roots: Record<RecordKind, Y.Map<Y.Map<unknown>>>;
  private readonly metaMaps: Record<string, Y.Map<string>>;
  /** Kind of a root map, for forwarding its changes. */
  private readonly kindOfRoot = new Map<Y.AbstractType<unknown>, RecordKind>();
  private forwarding = false;
  private readonly unsubscribe: () => void;
  private readonly onTransaction: (transaction: Y.Transaction) => void;

  constructor(store: CompactDocument, options: CompactTokenMirrorOptions = {}) {
    this.store = store;
    this.ydoc = new Y.Doc({ gc: false });
    this.ydoc.clientID = store.clientID;
    this.roots = {
      tokenSet: this.ydoc.getMap(ROOT_OF.tokenSet),
      token: this.ydoc.getMap(ROOT_OF.token),
      theme: this.ydoc.getMap(ROOT_OF.theme),
      themeGroup: this.ydoc.getMap(ROOT_OF.themeGroup),
    };
    for (const [kind, root] of Object.entries(this.roots))
      this.kindOfRoot.set(root as Y.AbstractType<unknown>, kind as RecordKind);
    this.metaMaps = {
      [ACTIVE_THEMES]: this.ydoc.getMap(ACTIVE_THEMES),
      [SET_STATUSES]: this.ydoc.getMap(SET_STATUSES),
    };
    this.ydoc.transact(() => {
      for (const kind of Object.keys(this.roots) as RecordKind[]) {
        for (const id of store.ids(kind))
          if (store.isLive(kind, id)) this.writeRecord(kind, id);
      }
      this.writeMeta(null);
    }, MIRROR_APPLY);
    this.tokenStore = new TokenStore(
      this.ydoc,
      this.roots.tokenSet,
      this.roots.theme,
      this.roots.themeGroup,
      this.metaMaps[ACTIVE_THEMES]!,
      this.metaMaps[SET_STATUSES]!,
      options.origin ?? this,
      { tokensRoot: this.roots.token },
    );
    this.onTransaction = (transaction) => {
      if (transaction.origin === MIRROR_APPLY) return;
      this.forward(transaction);
    };
    this.ydoc.on('afterTransaction', this.onTransaction);
    this.unsubscribe = store.subscribe((change) => this.apply(change));
  }

  destroy(): void {
    this.unsubscribe();
    this.ydoc.off('afterTransaction', this.onTransaction);
    this.tokenStore.destroy();
    this.ydoc.destroy();
  }

  // --- compact → mirror ------------------------------------------------------

  private writeRecord(kind: RecordKind, id: string): void {
    const root = this.roots[kind];
    const record = root.get(id);
    if (!record) {
      const fresh = new Y.Map<unknown>();
      // Every record but a flat token carries its id.
      if (kind !== 'token') fresh.set(SYS_ID, id);
      this.store.forEachProp(kind, id, (key, value) => {
        if (!SKIPPED.has(key)) fresh.set(key, value);
      });
      if (kind === 'tokenSet') fresh.set(SET_TOKENS, new Y.Map());
      root.set(id, fresh);
      return;
    }
    const present = new Set<string>();
    this.store.forEachProp(kind, id, (key, value) => {
      if (SKIPPED.has(key)) return;
      present.add(key);
      if (!jsonEqual(plain(record!.get(key)), value)) record!.set(key, value);
    });
    for (const key of [...record.keys()]) {
      if (key === SYS_ID || (kind === 'tokenSet' && key === SET_TOKENS))
        continue;
      if (!present.has(key)) record.delete(key);
    }
  }

  /** Mirror the meta entity's map entries (`keys`: only those; `null`: all). */
  private writeMeta(changed: Iterable<string> | null): void {
    const keys = changed === null ? null : [...changed];
    const live = this.store.isLive('meta', COMPACT_META_ENTITY);
    for (const [name, prefix] of META_MAPS) {
      const map = this.metaMaps[name]!;
      const wanted = new Map<string, string>();
      if (live)
        this.store.forEachProp('meta', COMPACT_META_ENTITY, (key, value) => {
          if (key.startsWith(prefix) && typeof value === 'string')
            wanted.set(decodeURIComponent(key.slice(prefix.length)), value);
        });
      const scope =
        keys === null
          ? null
          : new Set(
              keys
                .filter((key) => key.startsWith(prefix))
                .map((key) => decodeURIComponent(key.slice(prefix.length))),
            );
      if (scope?.size === 0) continue;
      for (const [entry, value] of wanted)
        if ((!scope || scope.has(entry)) && map.get(entry) !== value)
          map.set(entry, value);
      for (const entry of [...map.keys()])
        if ((!scope || scope.has(entry)) && !wanted.has(entry))
          map.delete(entry);
    }
  }

  private apply(change: DocumentChange): void {
    if (this.forwarding) return;
    let any = false;
    for (const entity of change.entities.values())
      if (entity.kind !== 'node' && entity.kind !== 'page') any = true;
    if (!any) return;
    this.ydoc.transact(() => {
      for (const entity of change.entities.values()) {
        if (entity.kind === 'meta') {
          if (entity.id === COMPACT_META_ENTITY)
            this.writeMeta(entity.keys.keys());
          continue;
        }
        if (!(entity.kind in ROOT_OF)) continue;
        const kind = entity.kind as RecordKind;
        if (this.store.isLive(kind, entity.id))
          this.writeRecord(kind, entity.id);
        else if (this.roots[kind].has(entity.id))
          this.roots[kind].delete(entity.id);
      }
    }, MIRROR_APPLY);
  }

  // --- mirror → compact ------------------------------------------------------

  private forward(transaction: Y.Transaction): void {
    // The server takes a token only into a live Set and out of a live Set, so
    // Sets are written before every token and removed after them.
    const setWrites: (() => void)[] = [];
    const writes: (() => void)[] = [];
    const setRemovals: (() => void)[] = [];
    const records = new Map<
      string,
      { kind: RecordKind; id: string; keys: Set<string> }
    >();
    transaction.changed.forEach((keys, type) => {
      const rootKind = this.kindOfRoot.get(type as Y.AbstractType<unknown>);
      if (rootKind) {
        for (const id of keys) {
          if (id === null) continue;
          const record = this.roots[rootKind].get(id);
          const phase =
            rootKind !== 'tokenSet' ? writes : record ? setWrites : setRemovals;
          phase.push(() => this.forwardRecord(rootKind, id, record, null));
        }
        return;
      }
      for (const [name, map] of Object.entries(this.metaMaps)) {
        if (type !== (map as Y.AbstractType<unknown>)) continue;
        for (const entry of keys) {
          if (entry === null) continue;
          writes.push(() => this.forwardMeta(name, entry, map.get(entry)));
        }
        return;
      }
      const parent = type._item?.parent as Y.AbstractType<unknown> | undefined;
      const parentKind = parent ? this.kindOfRoot.get(parent) : undefined;
      const id = type._item?.parentSub;
      if (!parentKind || typeof id !== 'string') return;
      const slot = `${parentKind}\u0000${id}`;
      let entry = records.get(slot);
      if (!entry)
        records.set(slot, (entry = { kind: parentKind, id, keys: new Set() }));
      for (const key of keys) if (key !== null) entry.keys.add(key);
    });
    for (const { kind, id, keys } of records.values())
      writes.push(() =>
        this.forwardRecord(kind, id, this.roots[kind].get(id), keys),
      );
    const phases = [setWrites, writes, setRemovals];
    if (phases.every((phase) => phase.length === 0)) return;
    this.forwarding = true;
    try {
      this.store.transact(transaction.origin, () => {
        for (const phase of phases) for (const write of phase) write();
      });
    } finally {
      this.forwarding = false;
    }
  }

  /** One record's state (`keys`: only those keys; `null`: the whole record). */
  private forwardRecord(
    kind: RecordKind,
    id: string,
    record: Y.Map<unknown> | undefined,
    keys: Set<string> | null,
  ): void {
    const store = this.store;
    if (!record || record._item?.deleted) {
      if (store.isLive(kind, id)) store.tombstone(kind, id);
      return;
    }
    const props: Record<string, JsonValue> = {};
    for (const [key, value] of record) {
      if (key === SYS_ID || (kind === 'tokenSet' && key === SET_TOKENS))
        continue;
      const json = plain(value);
      if (json !== undefined) props[key] = json;
    }
    if (!store.exists(kind, id)) {
      store.create(kind as EntityKind, id, props);
      return;
    }
    const setBefore =
      kind === 'token' ? store.get(kind, id, TOKEN_SET_ID) : undefined;
    // A token a peer left under a deleted Set takes no writes: it comes back
    // as a new one.
    if (
      typeof setBefore === 'string' &&
      !store.isLive('tokenSet', setBefore) &&
      store.exists('tokenSet', setBefore) &&
      store.isLive(kind, id)
    )
      store.tombstone(kind, id);
    if (!store.isLive(kind, id)) {
      // Into its Set first, while still deleted: the Set it left may be
      // deleted, and the server restores a token only under a live one.
      const setId = props[TOKEN_SET_ID];
      if (kind === 'token' && setBefore !== setId)
        store.set(kind, id, TOKEN_SET_ID, setId);
      store.untombstone(kind, id, true);
    }
    const scope =
      keys ?? new Set([...Object.keys(props), ...this.keysOf(kind, id)]);
    for (const key of scope) {
      if (SKIPPED.has(key)) continue;
      const value = props[key];
      if (!jsonEqual(store.get(kind, id, key), value))
        store.set(kind, id, key, value);
    }
  }

  private keysOf(kind: EntityKind, id: string): string[] {
    const keys: string[] = [];
    this.store.forEachProp(kind, id, (key) => keys.push(key));
    return keys;
  }

  private forwardMeta(
    name: string,
    entry: string,
    value: string | undefined,
  ): void {
    const store = this.store;
    if (!store.exists('meta', COMPACT_META_ENTITY)) {
      if (value === undefined) return;
      store.create('meta', COMPACT_META_ENTITY, {});
    }
    const key = entryKey(name, entry);
    if (store.get('meta', COMPACT_META_ENTITY, key) !== value)
      store.set('meta', COMPACT_META_ENTITY, key, value);
  }
}
