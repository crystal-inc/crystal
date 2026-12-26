/**
 * `CompactDocument`, the client side of the compact document model: the
 * committed, server-ordered {@link CompactDocumentState} plus a PENDING
 * overlay of this client's unacknowledged batches. Every read answers the
 * EFFECTIVE state, committed + pending (+ the open transaction).
 *
 * Writes happen inside a transaction ({@link transact}); each one is a
 * document op applied to the overlay at once (read-your-own-writes), and the
 * outermost transaction's ops become ONE {@link ClientBatch} handed to the
 * {@link CompactOutbox}. The server answers it:
 *
 * - {@link acknowledge}, accepted at `seq`: the batch moves into the
 *   committed state and leaves the overlay;
 * - {@link reject}, refused: the batch is dropped, the overlay re-derived
 *   from the batches that remain, and whatever that changes is published;
 * - {@link applyRemote}, another client's batch: applied to the committed
 *   state; keys this client still has pending stay masked by the overlay
 *   (its own later-sequenced write will win), the rest is published.
 *
 * Every committed change (local, acknowledged, rejected, remote) is
 * published as one {@link DocumentChange} to the scene graphs (first) and to
 * history recorders (after), so a page graph, a token mirror and the history
 * manager all see one stream.
 *
 * Liveness: an entity is LIVE while it exists and its own `sys:tombstone` is
 * not set. A node whose parent is tombstoned is still live (it reads as a
 * root of its page, exactly as the Yjs graph projects an orphan); the server
 * agrees (`@repo/document-ops` `inheritsDeletion`: a node tombstone does not
 * cascade to the nodes under it), so it accepts writes into an orphan. A node
 * on a tombstoned page is not shown: no graph serves that page.
 */
import { jsonEqual } from '../utils/equality';
import {
  CompactDocumentState,
  decodeBase64,
  DOCUMENT_OPS_LIMITS,
  openSnapshot,
  ownerOf,
  type SnapshotReader,
  encodeBase64,
  readPlacement,
  replayBatch,
  SYS_PLACEMENT,
  SYS_TOMBSTONE,
  type BroadcastBatch,
  type Cell,
  type ClientBatch,
  type DocumentOp,
  type EntityKind,
  type JsonValue,
  type Rejection,
} from '@repo/document-ops';
import { createCacheScope, generateId, sha256 } from '@repo/shared';
import type { SceneTransactionProvenance } from '../scene/changeFacts';
import type { TextBodyEventEffect } from '../scene/textBodyEvents';
import { CompactTextBodies } from './CompactTextBodies';

/** Where finished batches go (the realtime transport, a test server, …). */
export interface CompactOutbox {
  send(batch: ClientBatch): void;
}

/** What one entity's change looked like. */
export interface EntityChange {
  readonly kind: EntityKind;
  readonly id: string;
  /** The record existed (live or tombstoned) before the change. */
  readonly existedBefore: boolean;
  /** It was live before the change. */
  readonly liveBefore: boolean;
  /** A `create` landed (locally or from the server). */
  created: boolean;
  /** Its tombstone was set at some point during the change. */
  removed: boolean;
  /** Written keys → value BEFORE the change (`undefined`: absent), in
   * first-write order. */
  readonly keys: Map<string, JsonValue | undefined>;
  /** Bumped on every write inside an open transaction. */
  version: number;
  /** The incarnation the entity had before the change. */
  readonly incarnationBefore: number;
  /**
   * For a key holding a plain object (a collection row), the fields any write
   * of the change actually changed: a field set and set back still counts,
   * as a Yjs map reports the key it overwrote.
   */
  readonly fields?: Map<string, Set<string>>;
}

/** Fields whose values differ between two row objects (non-objects: none). */
function changedFields(
  a: JsonValue | undefined,
  b: JsonValue | undefined,
  into: Set<string>,
): void {
  const objectOf = (v: JsonValue | undefined) =>
    typeof v === 'object' && v !== null && !Array.isArray(v)
      ? (v as Record<string, JsonValue>)
      : null;
  const left = objectOf(a);
  const right = objectOf(b);
  if (!left && !right) return;
  for (const field of new Set([
    ...Object.keys(left ?? {}),
    ...Object.keys(right ?? {}),
  ]))
    if (!jsonEqual(left?.[field], right?.[field])) into.add(field);
}

/** One published change. */
export interface DocumentChange {
  /** Full local body replacements, distinct from incremental typing. */
  readonly replacements?: ReadonlySet<string>;
  readonly provenance: SceneTransactionProvenance;
  /** `kind\u0000id` → change, in first-write order. */
  readonly entities: ReadonlyMap<string, EntityChange>;
  /** Node id → what its body did (`null`: unknown, e.g. not materialized). */
  readonly text: ReadonlyMap<string, TextBodyEventEffect | null>;
  /** Text bodies that were dropped and rebuilt (a rejected body update). */
  readonly rebuiltBodies: ReadonlySet<string>;
  /** The ops of the change, in order (local: the batch sent). */
  readonly ops: readonly DocumentOp[];
  /** Records created and removed again inside the change (never visible). */
  readonly transient?: ReadonlySet<string>;
  /** For a local change, the batch handed to the outbox. */
  readonly batch?: ClientBatch;
}

export type DocumentChangeListener = (change: DocumentChange) => void;

/**
 * What a durable copy of the document has to record (`CompactPersistence`):
 * the pending batch list after any change to it, and every batch that entered
 * the committed state (this client's own acknowledged batch, or another
 * client's), in sequence order.
 */
export type CompactLedgerEvent =
  | { readonly kind: 'pending'; readonly batches: readonly ClientBatch[] }
  | {
      readonly kind: 'committed';
      readonly seq: number;
      readonly batch: ClientBatch;
    };

export type CompactLedgerListener = (event: CompactLedgerEvent) => void;

export interface CompactDocumentOptions {
  readonly outbox?: CompactOutbox;
  /** Client id the text bodies (and scratch documents) write under. */
  readonly clientID?: number;
  readonly mintOpId?: () => string;
  /**
   * Seed of the committed revision chain ({@link CompactDocument.revision}).
   * Two documents holding the same committed state must be given the same
   * seed; omitted, it is derived from the committed head sequence.
   */
  readonly revisionSeed?: string;
}

/** A write recorded in the open transaction, in order (graphs replay it). */
export interface JournalEntry {
  readonly kind: EntityKind;
  readonly id: string;
  /** The written key; `null` for a create, {@link TEXT_JOURNAL_KEY} for a
   * text op. */
  readonly key: string | null;
}

/** Journal key of a body update. */
export const TEXT_JOURNAL_KEY = '\u0000text';

type OverlayValue = JsonValue | typeof DELETED;
const DELETED: unique symbol = Symbol('compact.deleted');

interface OverlayEntity {
  created: boolean;
  readonly props: Map<string, OverlayValue>;
}

type ClassifyWrite = (origin: unknown) => 'action' | 'derived' | 'independent';

interface AtomicHold {
  readonly start: number;
  readonly classify: ClassifyWrite;
}

interface OpenTransaction {
  replacements?: Set<string>;
  readonly origin: unknown;
  readonly ops: DocumentOp[];
  readonly log: Map<string, EntityChange>;
  readonly text: Set<string>;
  readonly journal: JournalEntry[];
}

export const entityKey = (kind: EntityKind, id: string): string =>
  `${kind}\u0000${id}`;

const ROOT_PARENT = '\u0000root';
const parentRefKey = (kind: EntityKind | null, id: string | null): string =>
  kind === null || id === null ? ROOT_PARENT : entityKey(kind, id);

let documentSerial = 0;

export class CompactDocument {
  readonly committed: CompactDocumentState;
  readonly clientID: number;
  readonly bodies: CompactTextBodies;

  private readonly outbox: CompactOutbox | undefined;
  private readonly mintOpId: () => string;
  private pending: ClientBatch[] = [];
  /** Effective overlay of every pending batch and the open transaction. */
  private overlay: Record<EntityKind, Map<string, OverlayEntity>> =
    emptyOverlay();
  /** Pending text updates per node, in order. */
  private pendingText = new Map<string, Uint8Array[]>();
  private txn: OpenTransaction | null = null;
  private writeVersion = 0;

  private readonly listeners = new Set<DocumentChangeListener>();
  private readonly afterListeners = new Set<DocumentChangeListener>();
  private readonly publishQueue: DocumentChange[] = [];
  private publishing = false;

  /** Effective raw parent of every node record: `kind\0id` or ROOT_PARENT. */
  private readonly nodeParent = new Map<string, string>();
  /** Inverse of {@link nodeParent}: parent ref → node ids. */
  private readonly childrenOf = new Map<string, Set<string>>();
  /** Memo: node id → the page its placement chain reaches (`null`: none). */
  private readonly pageMemo = new Map<string, string | null>();
  /** Owner: this document. Bumped on every create; names an incarnation. */
  private readonly incarnations = new Map<string, number>();
  private nextIncarnation = 0;
  private destroyed = false;

  /** Host permission check, run before a LOCAL transaction opens. */
  private localWriteGuard: (() => void) | null = null;
  /** Nesting depth of {@link holdOutbound}; batches made meanwhile wait. */
  private holdDepth = 0;
  /** Local batches made while held, in order (all at the tail of `pending`). */
  private readonly held = new Map<ClientBatch, unknown>();
  /** Start of the unsettled action within the held tail. Transport-only
   * holds can outlive an atomic action and still have durable batches. */
  private action: AtomicHold | null = null;
  private readonly ledgerListeners = new Set<CompactLedgerListener>();
  /** Fold over every batch the committed state replayed, by op id. */
  private committedChain: string;

  /** Lazily decoded pages of the snapshot this document was opened from. */
  private readonly snapshot: SnapshotReader | null;
  private readonly cacheScope = createCacheScope();
  /** Node-row directory of each cold page. Valid while the page stays unloaded:
   * the snapshot bytes are immutable; bounded by the snapshot's page count. */
  private readonly coldPageLookups = this.cacheScope.map<
    string,
    (id: string) => boolean
  >();

  /**
   * Open a CDS2 snapshot LAZILY: the base chunk (pages, tokens, meta) is
   * decoded now, each page's nodes and bodies when {@link loadPage} (or a
   * page graph) first asks for them.
   */
  static fromSnapshot(
    bytes: Uint8Array,
    options: CompactDocumentOptions = {},
  ): CompactDocument {
    const reader = openSnapshot(bytes);
    return new CompactDocument(reader.state, options, reader);
  }

  constructor(
    state = new CompactDocumentState(),
    options: CompactDocumentOptions = {},
    snapshot: SnapshotReader | null = null,
  ) {
    this.committed = state;
    this.snapshot = snapshot;
    this.outbox = options.outbox;
    this.clientID = options.clientID ?? Math.floor(Math.random() * 2 ** 31) + 1;
    const serial = ++documentSerial;
    let counter = 0;
    this.mintOpId =
      options.mintOpId ??
      (() =>
        `${this.clientID.toString(36)}.${serial}.${++counter}.${generateId()}`);
    this.bodies = new CompactTextBodies({
      clientID: this.clientID,
      bodyUpdates: (nodeId) => this.bodyUpdates(nodeId),
      recordBodyUpdate: (nodeId, update, origin) =>
        this.recordBodyUpdate(nodeId, update, origin),
    });
    this.committedChain = options.revisionSeed ?? `seq:${state.headSeq}`;
    this.indexNodes();
  }

  // --- Revision ------------------------------------------------------------

  /**
   * A content identity of the EFFECTIVE state: the committed chain (a fold of
   * every sequenced batch's op id over the seed) continued over the pending
   * batches' op ids. Folding an acknowledged batch into the committed chain
   * gives the same value it had while pending, so an acknowledgement with no
   * remote batch in between does not move it; a remote batch, a rejection, a
   * new local batch and coalescing held batches do.
   */
  /** The committed part of {@link revision} (a durable copy stores it as the
   * next open's `revisionSeed`). */
  get committedRevision(): string {
    return this.committedChain;
  }

  get revision(): string {
    let chain = this.committedChain;
    for (const batch of this.pending) chain = foldRevision(chain, batch.opId);
    return chain;
  }

  // --- Host integration ----------------------------------------------------

  /**
   * Install the host's permission check for local writes: it runs before an
   * outermost LOCAL transaction opens (not for server answers, and not for a
   * body document's own change, which has already happened). `null` removes it.
   */
  setLocalWriteGuard(guard: (() => void) | null): void {
    this.localWriteGuard = guard;
  }

  /**
   * Hold outbound batches: local transactions still commit (and publish) at
   * once, but their batches reach the outbox only when the last hold is
   * released, coalesced in order into as few batches as the op limit allows,
   * one user action, one batch. An atomic caller classifies local
   * writes and can withdraw its writes on rollback. Transport-only holds
   * remain nestable. Returns the release (idempotent).
   */
  holdOutbound(classify?: ClassifyWrite): (outcome?: 'rollback') => void {
    const start = this.held.size;
    if (classify) {
      if (this.action !== null)
        throw new Error('An atomic hold is already open');
      this.action = { start, classify };
    }
    this.holdDepth += 1;
    let released = false;
    return (outcome) => {
      if (released) return;
      released = true;
      try {
        if (outcome === 'rollback' && classify)
          this.withdrawAction(start, classify);
      } finally {
        if (classify) this.action = null;
        this.holdDepth -= 1;
        if (this.holdDepth === 0) this.flushHeld();
        else if (classify && this.held.size > start) this.publishPending();
      }
    };
  }

  /**
   * Remove the failed writer and its history inverses from the overlay.
   * Sending both is unsafe even when their net local effect was zero: a
   * newer server value may be hidden by that overlay or still in flight.
   * Other local writers (e.g. typing) keep their own batches in order.
   */
  private withdrawAction(start: number, classify: ClassifyWrite): void {
    const held = [...this.held.entries()].slice(start);
    const retained = new Set<string>();
    const sharedBodies = new Set<string>();
    for (const [batch, origin] of held) {
      if (classify(origin) !== 'independent') continue;
      for (const op of batch.ops) {
        // An independent insert or move can need the action's new ancestors.
        this.retainOwnerChain(
          retained,
          op.op === 'text' ? 'node' : op.kind,
          op.id,
        );
        // Later local body updates can depend on earlier CRDT clocks. In
        // that case keep the text updates with their selective text undo.
        if (op.op === 'text') sharedBodies.add(op.id);
      }
    }
    const removed: DocumentOp[] = [];
    const survivors = new Map<ClientBatch, unknown>();
    for (const [batch, origin] of held) {
      const role = classify(origin);
      if (role === 'independent') {
        survivors.set(batch, origin);
        continue;
      }
      const keep = batch.ops.filter((op) => {
        if (op.op === 'text' && sharedBodies.has(op.id)) return true;
        // Derived metadata (e.g. dismissing the empty-page intro) follows
        // a surviving edit, but must never keep a cancelled page alive.
        if (
          op.op !== 'text' &&
          (op.op === 'create' || role === 'derived') &&
          retained.has(entityKey(op.kind, op.id))
        )
          return true;
        removed.push(op);
        return false;
      });
      if (keep.length) survivors.set({ ...batch, ops: keep }, origin);
    }
    if (!removed.length) return;
    this.withdraw(removed, () => {
      this.pending.length -= held.length;
      for (const [batch] of held) this.held.delete(batch);
      for (const [batch, writer] of survivors) {
        this.pending.push(batch);
        this.held.set(batch, writer);
      }
    });
  }

  private retainOwnerChain(
    retained: Set<string>,
    kind: EntityKind,
    id: string,
  ): void {
    for (;;) {
      const key = entityKey(kind, id);
      if (retained.has(key)) return;
      retained.add(key);
      const parent = ownerOf(this, kind, id);
      if (!parent) return;
      kind = parent.kind;
      id = parent.id;
    }
  }

  private flushHeld(): void {
    const held = [...this.held.keys()];
    this.held.clear();
    if (held.length === 0) return;
    const first = this.pending.indexOf(held[0]!);
    if (first === -1 || this.pending.length - first !== held.length) {
      // Not the tail any more (cannot happen: only local commits append).
      for (const batch of held) this.outbox?.send(batch);
      return;
    }
    const merged: ClientBatch[] = [];
    let current: { opId: string; baseSeq: number; ops: DocumentOp[] } | null =
      null;
    for (const batch of held) {
      if (
        current &&
        current.ops.length + batch.ops.length <=
          DOCUMENT_OPS_LIMITS.maxOpsPerBatch
      ) {
        current.ops.push(...batch.ops);
        continue;
      }
      if (current) merged.push(current);
      current = {
        opId: batch.opId,
        baseSeq: batch.baseSeq,
        ops: [...batch.ops],
      };
    }
    if (current) merged.push(current);
    this.pending.splice(first, held.length, ...merged);
    this.publishPending();
    for (const batch of merged) this.outbox?.send(batch);
  }

  // The WAL must never restore a half-finished action after a crash.
  // An answer to an older batch may arrive while the current one is held.
  private publishPending(): void {
    this.emitLedger({ kind: 'pending', batches: this.pendingBatches });
  }

  /** Durable-copy events (see {@link CompactLedgerEvent}). */
  subscribeLedger(listener: CompactLedgerListener): () => void {
    this.ledgerListeners.add(listener);
    return () => this.ledgerListeners.delete(listener);
  }

  private emitLedger(event: CompactLedgerEvent): void {
    for (const listener of [...this.ledgerListeners]) listener(event);
  }

  /**
   * Re-establish pending batches a durable copy kept (a reload before the
   * server answered them). Only before anything read the document: no graph,
   * no transaction, nothing pending. `send` hands them to the outbox again.
   */
  restorePending(
    batches: readonly ClientBatch[],
    options: { readonly send?: boolean } = {},
  ): void {
    if (this.txn || this.pending.length > 0)
      throw new Error(
        'CompactDocument.restorePending: document already in use',
      );
    if (batches.length === 0) return;
    this.pending = [...batches];
    this.rebuildOverlay();
    this.nodeParent.clear();
    this.childrenOf.clear();
    this.pageMemo.clear();
    this.indexNodes();
    if (options.send)
      for (const batch of this.pending) this.outbox?.send(batch);
  }

  /**
   * Replay batches a durable copy sequenced after its snapshot into the
   * committed state, silently, like {@link restorePending}, only before
   * anything read the document. Decodes every page first (a log entry may
   * touch any page).
   */
  replayCommitted(
    entries: readonly { readonly seq: number; readonly batch: ClientBatch }[],
  ): void {
    if (this.txn || this.pending.length > 0)
      throw new Error(
        'CompactDocument.replayCommitted: document already in use',
      );
    if (entries.length === 0) return;
    this.snapshot?.loadAll();
    this.coldPageLookups.clear();
    for (const { seq, batch } of entries) {
      if (seq <= this.committed.headSeq) continue;
      replayBatch(this.committed, batch, seq);
      this.committedChain = foldRevision(this.committedChain, batch.opId);
    }
    this.nodeParent.clear();
    this.childrenOf.clear();
    this.pageMemo.clear();
    this.indexNodes();
  }

  /** Hand every pending batch to the outbox again (a reconnect). */
  resendPending(): void {
    for (const batch of this.pending)
      if (!this.held.has(batch)) this.outbox?.send(batch);
  }

  /** Decode every page of a lazily opened snapshot. */
  loadAllPages(): void {
    if (!this.snapshot) return;
    this.snapshot.loadAll();
    this.coldPageLookups.clear();
    this.indexNodes();
  }

  // --- Effective reads ---------------------------------------------------

  /** The record exists (live or tombstoned). */
  exists(kind: EntityKind, id: string): boolean {
    return (
      this.overlay[kind].get(id)?.created === true ||
      this.committed.exists(kind, id)
    );
  }

  isLive(kind: EntityKind, id: string): boolean {
    return this.exists(kind, id) && this.get(kind, id, SYS_TOMBSTONE) !== true;
  }

  get(kind: EntityKind, id: string, key: string): JsonValue | undefined {
    const entity = this.overlay[kind].get(id);
    if (entity) {
      const value = entity.props.get(key);
      if (value !== undefined) return value === DELETED ? undefined : value;
      // A pending create defines the whole record.
      if (entity.created) return undefined;
    }
    return this.committed.get(kind, id, key);
  }

  has(kind: EntityKind, id: string, key: string): boolean {
    return this.get(kind, id, key) !== undefined;
  }

  /**
   * A reader bound to one entity: the same answers as {@link get} /
   * {@link forEachProp}, without resolving the entity on every key (a node
   * decode reads ~60 keys). Valid until the next write to the entity.
   */
  cursor(kind: EntityKind, id: string): PropertyCursor {
    const overlay = this.overlay[kind].get(id);
    const record = this.committed.entities[kind].get(id);
    return new PropertyCursor(
      record?.created != null && overlay?.created !== true
        ? record.props
        : null,
      overlay?.props ?? null,
      overlay?.created === true,
    );
  }

  /** Every present property, committed keys first (insertion order). */
  forEachProp(
    kind: EntityKind,
    id: string,
    fn: (key: string, value: JsonValue) => void,
  ): void {
    const entity = this.overlay[kind].get(id);
    const record = this.committed.entities[kind].get(id);
    const committedLive = record?.created != null && entity?.created !== true;
    if (committedLive) {
      for (const [key, cell] of record!.props) {
        const over = entity?.props.get(key);
        if (over !== undefined) {
          if (over !== DELETED) fn(key, over);
          continue;
        }
        if (cell.value !== undefined) fn(key, cell.value);
      }
    }
    if (entity) {
      for (const [key, value] of entity.props) {
        if (value === DELETED) continue;
        if (committedLive && record!.props.has(key)) continue;
        fn(key, value);
      }
    }
  }

  /** Every record id of `kind` (live or tombstoned). */
  *ids(kind: EntityKind): IterableIterator<string> {
    for (const id of this.committed.ids(kind)) yield id;
    for (const [id, entity] of this.overlay[kind])
      if (entity.created && !this.committed.exists(kind, id)) yield id;
  }

  /** The committed cell, for diffing what a server batch replaced. */
  private committedCell(
    kind: EntityKind,
    id: string,
    key: string,
  ): Cell | undefined {
    return this.committed.entities[kind].get(id)?.props.get(key);
  }

  /** Only settled batches may survive a reload or a realtime handoff. */
  get pendingBatches(): readonly ClientBatch[] {
    const held = this.action === null ? 0 : this.held.size - this.action.start;
    return held > 0 ? this.pending.slice(0, -held) : this.pending;
  }

  /** Synchronous reads and in-memory captures include the open action. */
  get effectiveBatches(): readonly ClientBatch[] {
    return this.pending;
  }

  get inTransaction(): boolean {
    return this.txn !== null;
  }

  /** Graph observers and their derived indexes may still be catching up. */
  get hasUnpublishedChanges(): boolean {
    return this.inTransaction || this.publishing;
  }

  /** The open transaction's write journal (graphs replay it for in-batch reads). */
  get journal(): readonly JournalEntry[] {
    return this.txn?.journal ?? EMPTY_JOURNAL;
  }

  /** The open transaction's entry for an entity, if it wrote one. */
  pendingEntity(kind: EntityKind, id: string): EntityChange | undefined {
    return this.txn?.log.get(entityKey(kind, id));
  }

  /** Bumped on every write: invalidates in-transaction caches. */
  get version(): number {
    return this.writeVersion;
  }

  // --- Hierarchy index -----------------------------------------------------

  /** The node's effective raw parent: a node id, or `null` for a page root /
   * missing placement. Pages are not returned. */
  nodeParentId(id: string): string | null {
    const ref = this.nodeParent.get(id);
    if (ref === undefined || ref === ROOT_PARENT) return null;
    const [kind, parentId] = ref.split('\u0000') as [EntityKind, string];
    return kind === 'node' ? parentId : null;
  }

  /** The page a node's placement chain reaches, through live and tombstoned
   * records; `null` when it reaches none. */
  pageOf(id: string): string | null {
    const memo = this.pageMemo.get(id);
    if (memo !== undefined) return memo;
    const chain: string[] = [];
    let current: string | null = id;
    let page: string | null = null;
    const seen = new Set<string>();
    while (current !== null && !seen.has(current)) {
      const known = this.pageMemo.get(current);
      if (known !== undefined) {
        page = known;
        break;
      }
      seen.add(current);
      chain.push(current);
      const ref = this.nodeParent.get(current);
      if (ref === undefined || ref === ROOT_PARENT) break;
      const [kind, parentId] = ref.split('\u0000') as [EntityKind, string];
      if (kind === 'page') {
        page = parentId;
        break;
      }
      current = kind === 'node' ? parentId : null;
    }
    for (const node of chain) this.pageMemo.set(node, page);
    return page;
  }

  private *coldPagesContainingNode(id: string): Generator<string> {
    const snapshot = this.snapshot;
    if (!snapshot) return;
    for (const pageId of snapshot.pageIds) {
      if (snapshot.isLoaded(pageId)) continue;
      let ownsNode = this.coldPageLookups.get(pageId);
      if (!ownsNode) {
        ownsNode = snapshot.createPageNodeLookup(pageId);
        this.coldPageLookups.set(pageId, ownsNode);
      }
      if (ownsNode(id)) yield pageId;
    }
  }

  /** A cold row may be deleted. Callers that can decline on a possible match need not decode its page. */
  mayContainNode(id: string): boolean {
    if (this.isLive('node', id)) return true;
    if (!this.snapshot || this.nodeParent.has(id)) return false;
    return !this.coldPagesContainingNode(id).next().done;
  }

  /** Page ownership for one synchronous read. Loaded nodes use the placement index.
   * Resolve cold row ownership without hydrating pages that merely reference the ID. */
  createNodePageLookup(): (id: string) => string | null {
    return (id) => {
      if (!this.nodeParent.has(id) && this.snapshot) {
        for (const pageId of this.coldPagesContainingNode(id)) {
          this.loadPage(pageId);
          if (this.nodeParent.has(id)) break;
        }
      }
      // Placement survives deletion for undo. Ownership queries name live
      // canvas nodes on live pages, including earlier writes in this transaction.
      if (!this.isLive('node', id)) return null;
      const pageId = this.pageOf(id);
      return pageId !== null && this.isLive('page', pageId) ? pageId : null;
    };
  }

  /** Node records placed directly under a page, in no particular order. */
  pageRootIds(pageId: string): readonly string[] {
    return [...(this.childrenOf.get(entityKey('page', pageId)) ?? [])];
  }

  /** Node records whose raw parent is `id`. */
  rawChildIds(id: string): readonly string[] {
    return [...(this.childrenOf.get(entityKey('node', id)) ?? [])];
  }

  /** Every node record placed (transitively) under `id`. */
  rawDescendantIds(id: string): string[] {
    const out: string[] = [];
    const stack = [id];
    const seen = new Set<string>([id]);
    while (stack.length > 0) {
      for (const child of this.childrenOf.get(
        entityKey('node', stack.pop()!),
      ) ?? []) {
        if (seen.has(child)) continue;
        seen.add(child);
        out.push(child);
        stack.push(child);
      }
    }
    return out;
  }

  /** Every node record reachable from a page (its raw subtree). */
  pageNodeIds(pageId: string): string[] {
    const out: string[] = [];
    const stack = [...this.pageRootIds(pageId)];
    const seen = new Set<string>();
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(id);
      for (const child of this.childrenOf.get(entityKey('node', id)) ?? [])
        stack.push(child);
    }
    return out;
  }

  /** Is the page's chunk decoded (always, for a document not opened lazily)? */
  isPageLoaded(pageId: string): boolean {
    return this.snapshot?.isLoaded(pageId) ?? true;
  }

  /**
   * Decode one page's nodes and text bodies from the snapshot. A page must be
   * loaded before anything on it is read or written; a server batch touching
   * an unloaded page is applied to the committed state all the same (a later
   * load would decode it over those cells, so loading is idempotent only
   * before such a batch: the transport loads a page before applying into it).
   */
  loadPage(pageId: string): void {
    if (!this.snapshot || this.snapshot.isLoaded(pageId)) return;
    this.snapshot.loadPage(pageId);
    this.coldPageLookups.delete(pageId);
    this.indexNodes();
  }

  /** Index node records that entered the committed state outside a change
   * (hydration, a lazily loaded page). */
  indexNodes(): void {
    for (const id of this.ids('node')) {
      if (this.nodeParent.has(id)) continue;
      this.reindexNode(id);
    }
  }

  private reindexNode(id: string): void {
    const placement = readPlacement(this.get('node', id, SYS_PLACEMENT));
    let ref = ROOT_PARENT;
    if (placement && placement.parentId !== null) {
      ref = parentRefKey(placement.parentKind ?? 'node', placement.parentId);
    }
    const previous = this.nodeParent.get(id);
    if (previous === ref) return;
    if (previous !== undefined) {
      const siblings = this.childrenOf.get(previous);
      siblings?.delete(id);
      if (siblings?.size === 0) this.childrenOf.delete(previous);
    }
    // Children indexed before their parent arrived change pages with it.
    this.invalidatePages(id);
    this.nodeParent.set(id, ref);
    let siblings = this.childrenOf.get(ref);
    if (!siblings) this.childrenOf.set(ref, (siblings = new Set()));
    siblings.add(id);
  }

  private invalidatePages(id: string): void {
    // Nothing memoized yet (a bulk index of a decoded page): nothing to drop,
    // and walking each node's indexed descendants would make indexing a page
    // quadratic in its depth for no effect.
    if (this.pageMemo.size === 0) return;
    this.pageMemo.delete(id);
    for (const descendant of this.rawDescendantIds(id))
      this.pageMemo.delete(descendant);
  }

  // --- Incarnations --------------------------------------------------------

  incarnationOf(kind: EntityKind, id: string): number {
    const key = entityKey(kind, id);
    let incarnation = this.incarnations.get(key);
    if (incarnation === undefined)
      this.incarnations.set(key, (incarnation = ++this.nextIncarnation));
    return incarnation;
  }

  /** History restored a removed incarnation as the current one. */
  adoptIncarnation(kind: EntityKind, id: string, incarnation: number): void {
    this.incarnations.set(entityKey(kind, id), incarnation);
  }

  private bumpIncarnation(kind: EntityKind, id: string): void {
    this.incarnations.set(entityKey(kind, id), ++this.nextIncarnation);
  }

  // --- Listeners -----------------------------------------------------------

  /** Scene-level listeners (graphs, mirrors): run first. */
  subscribe(listener: DocumentChangeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** After-listeners (history recorders): run once every graph published. */
  subscribeAfter(listener: DocumentChangeListener): () => void {
    this.afterListeners.add(listener);
    return () => this.afterListeners.delete(listener);
  }

  // --- Transactions & writes ----------------------------------------------

  /** Run `fn` as one transaction (joins an open one). */
  transact(origin: unknown, fn: () => void): void {
    if (this.destroyed) throw new Error('CompactDocument is destroyed');
    if (this.txn) {
      fn();
      return;
    }
    this.localWriteGuard?.();
    this.openTransaction(origin, fn);
  }

  private openTransaction(origin: unknown, fn: () => void): void {
    if (this.txn) {
      fn();
      return;
    }
    const txn: OpenTransaction = {
      origin,
      ops: [],
      log: new Map(),
      text: new Set(),
      journal: [],
    };
    this.txn = txn;
    try {
      fn();
    } finally {
      this.txn = null;
      this.commit(txn);
    }
  }

  get transactionOrigin(): unknown {
    return this.txn?.origin;
  }

  create(
    kind: EntityKind,
    id: string,
    props: { readonly [key: string]: JsonValue },
  ): void {
    const txn = this.requireTxn();
    if (this.exists(kind, id))
      throw new Error(`CompactDocument.create: ${kind} ${id} already exists`);
    const entry = this.logEntry(txn, kind, id);
    entry.created = true;
    const entity = this.overlayEntity(kind, id);
    entity.created = true;
    for (const key of Object.keys(props)) {
      if (!entry.keys.has(key)) entry.keys.set(key, undefined);
      entity.props.set(key, props[key]!);
      txn.journal.push({ kind, id, key });
    }
    txn.journal.push({ kind, id, key: null });
    txn.ops.push({ op: 'create', kind, id, props: { ...props } });
    this.bumpIncarnation(kind, id);
    if (kind === 'node') this.reindexNode(id);
  }

  set(
    kind: EntityKind,
    id: string,
    key: string,
    value: JsonValue | undefined,
  ): void {
    const txn = this.requireTxn();
    // Removing a key the record does not hold, and the transaction never
    // wrote, changes nothing (as deleting a missing Y.Map key).
    if (
      value === undefined &&
      this.get(kind, id, key) === undefined &&
      !txn.log.get(entityKey(kind, id))?.keys.has(key)
    )
      return;
    const entry = this.logEntry(txn, kind, id);
    const previous = this.get(kind, id, key);
    if (!entry.keys.has(key)) entry.keys.set(key, previous);
    if (typeof value === 'object' || typeof previous === 'object') {
      const fields = ((
        entry as { fields?: Map<string, Set<string>> }
      ).fields ??= new Map());
      let set = fields.get(key);
      if (!set) fields.set(key, (set = new Set()));
      changedFields(previous, value, set);
    }
    this.overlayEntity(kind, id).props.set(
      key,
      value === undefined ? DELETED : value,
    );
    txn.journal.push({ kind, id, key });
    if (key === SYS_TOMBSTONE) {
      if (value === true) {
        entry.removed = true;
        txn.ops.push({ op: 'tombstone', kind, id });
      } else {
        txn.ops.push(
          value === undefined
            ? { op: 'set', kind, id, key, absent: true }
            : { op: 'set', kind, id, key, value },
        );
      }
    } else {
      txn.ops.push(
        value === undefined
          ? { op: 'set', kind, id, key, absent: true }
          : { op: 'set', kind, id, key, value },
      );
    }
    if (kind === 'node' && key === SYS_PLACEMENT) this.reindexNode(id);
  }

  tombstone(kind: EntityKind, id: string): void {
    this.set(kind, id, SYS_TOMBSTONE, true);
  }

  /** Clear a tombstone; `fresh` names a NEW incarnation (a re-created id). */
  untombstone(kind: EntityKind, id: string, fresh = false): void {
    const recreate = fresh && this.get(kind, id, SYS_TOMBSTONE) === true;
    // Older readers apply this idempotent set. New readers distinguish a
    // fresh incarnation from undo restoring the one that was deleted.
    if (recreate)
      this.requireTxn().ops.push({
        op: 'set',
        kind,
        id,
        key: SYS_TOMBSTONE,
        value: true,
      });
    this.set(kind, id, SYS_TOMBSTONE, undefined);
    if (recreate) this.bumpIncarnation(kind, id);
  }

  /** A full replacement supersedes earlier edits, even when the Yjs diff
   * happened to reuse a prefix or suffix from those edits. */
  noteBodyReplacement(id: string): void {
    const txn = this.requireTxn();
    if (this.action && this.action.classify(txn.origin) === 'independent')
      (txn.replacements ??= new Set()).add(id);
  }

  /** A body update for a node, as one `text` op. */
  text(nodeId: string, update: Uint8Array): void {
    const txn = this.requireTxn();
    this.logEntry(txn, 'node', nodeId);
    txn.text.add(nodeId);
    txn.journal.push({ kind: 'node', id: nodeId, key: TEXT_JOURNAL_KEY });
    txn.ops.push({ op: 'text', id: nodeId, update: encodeBase64(update) });
    let updates = this.pendingText.get(nodeId);
    if (!updates) this.pendingText.set(nodeId, (updates = []));
    updates.push(update);
  }

  private requireTxn(): OpenTransaction {
    if (!this.txn)
      throw new Error('CompactDocument: write outside a transaction');
    return this.txn;
  }

  private logEntry(
    txn: OpenTransaction,
    kind: EntityKind,
    id: string,
  ): EntityChange {
    const key = entityKey(kind, id);
    let entry = txn.log.get(key);
    if (!entry) {
      const existedBefore = this.exists(kind, id);
      entry = {
        kind,
        id,
        existedBefore,
        liveBefore: existedBefore && this.get(kind, id, SYS_TOMBSTONE) !== true,
        created: false,
        removed: false,
        keys: new Map(),
        version: 0,
        incarnationBefore: this.incarnationOf(kind, id),
      };
      txn.log.set(key, entry);
    }
    entry.version = ++this.writeVersion;
    return entry;
  }

  private overlayEntity(kind: EntityKind, id: string): OverlayEntity {
    let entity = this.overlay[kind].get(id);
    if (!entity)
      this.overlay[kind].set(
        id,
        (entity = { created: false, props: new Map() }),
      );
    return entity;
  }

  /** A node's body updates, committed then pending (a copy reproduces it). */
  textUpdatesOf(nodeId: string): readonly Uint8Array[] {
    return this.bodyUpdates(nodeId);
  }

  private bodyUpdates(nodeId: string): readonly Uint8Array[] {
    const committed = this.committed.textUpdates(nodeId);
    const pending = this.pendingText.get(nodeId);
    return pending ? [...committed, ...pending] : committed;
  }

  private recordBodyUpdate(
    nodeId: string,
    update: Uint8Array,
    origin: unknown,
  ): void {
    if (this.txn) this.text(nodeId, update);
    else this.openTransaction(origin, () => this.text(nodeId, update));
  }

  private commit(txn: OpenTransaction): void {
    if (txn.ops.length === 0) return;
    const batch: ClientBatch = {
      opId: this.mintOpId(),
      baseSeq: this.committed.headSeq,
      ops: txn.ops,
    };
    this.pending.push(batch);
    const text = new Map<string, TextBodyEventEffect | null>();
    for (const nodeId of txn.text)
      text.set(nodeId, this.bodies.takeEffect(nodeId));
    const entities = new Map<string, EntityChange>();
    const transient = new Set<string>();
    for (const [key, entry] of txn.log) {
      // A record created and removed again inside the transaction never
      // existed outside it.
      if (
        !entry.existedBefore &&
        !this.isLive(entry.kind, entry.id) &&
        entry.created
      ) {
        transient.add(key);
        continue;
      }
      // A key written and removed again inside the transaction stays listed
      // (absent before and after): the write touched the record, as a Yjs map
      // event with no net key change does.
      entities.set(key, entry);
    }
    if (this.holdDepth > 0) this.held.set(batch, txn.origin);
    else this.outbox?.send(batch);
    if (this.action === null) this.publishPending();
    this.publish({
      provenance: { local: true, origin: txn.origin },
      replacements: txn.replacements,
      entities,
      text,
      rebuiltBodies: EMPTY_SET,
      ops: txn.ops,
      batch,
      transient,
    });
  }

  // --- Server answers ------------------------------------------------------

  /** The server accepted `opId` at `seq`. */
  acknowledge(opId: string, seq: number): boolean {
    this.assertIdle('acknowledge');
    const at = this.pending.findIndex((batch) => batch.opId === opId);
    if (at === -1) return false;
    const batch = this.pending[at]!;
    if (this.held.has(batch)) return false;
    this.reconcile({ local: false, origin: null }, batch.ops, 'value', () => {
      this.pending.splice(at, 1);
      replayBatch(this.committed, batch, seq);
      this.committedChain = foldRevision(this.committedChain, batch.opId);
      this.rebuildOverlay();
    });
    this.emitLedger({ kind: 'committed', seq, batch });
    this.publishPending();
    return true;
  }

  /** The server refused `opId`: its writes leave the effective state. */
  reject(opId: string, _rejection: Rejection): boolean {
    this.assertIdle('reject');
    const at = this.pending.findIndex((batch) => batch.opId === opId);
    if (at === -1) return false;
    const batch = this.pending[at]!;
    if (this.held.has(batch)) return false;
    this.withdraw(batch.ops, () => this.pending.splice(at, 1));
    this.publishPending();
    return true;
  }

  private withdraw(ops: readonly DocumentOp[], remove: () => void): void {
    const rebuilt = new Set<string>();
    for (const op of ops) if (op.op === 'text') rebuilt.add(op.id);
    for (const nodeId of rebuilt) this.bodies.takeEffect(nodeId);
    this.reconcile(
      { local: false, origin: null },
      ops,
      'value',
      () => {
        remove();
        this.rebuildOverlay();
        for (const nodeId of rebuilt) this.bodies.invalidate(nodeId);
      },
      rebuilt,
    );
  }

  /** Another client's (or this client's echoed) accepted batch. The receiving
   * host can attach an in-memory origin without changing locality or the ledger. */
  applyRemote(batch: BroadcastBatch, origin: unknown = null): void {
    this.assertIdle('applyRemote');
    if (this.pending.some((own) => own.opId === batch.opId)) {
      this.acknowledge(batch.opId, batch.seq);
      return;
    }
    const clientBatch: ClientBatch = {
      opId: batch.opId,
      baseSeq: batch.seq - 1,
      ops: batch.ops,
    };
    this.reconcile({ local: false, origin }, batch.ops, 'cell', () => {
      replayBatch(this.committed, clientBatch, batch.seq);
      this.committedChain = foldRevision(this.committedChain, batch.opId);
      for (const op of batch.ops) {
        if (op.op !== 'text') continue;
        const bytes = decodeBase64(op.update);
        if (bytes) this.bodies.integrate(op.id, bytes);
      }
    });
    this.emitLedger({ kind: 'committed', seq: batch.seq, batch: clientBatch });
  }

  private assertIdle(method: string): void {
    if (this.txn)
      throw new Error(`CompactDocument.${method}() inside a transaction`);
  }

  private rebuildOverlay(): void {
    this.overlay = emptyOverlay();
    this.pendingText = new Map();
    for (const batch of this.pending) {
      for (const op of batch.ops) {
        switch (op.op) {
          case 'create': {
            const entity = this.overlayEntity(op.kind, op.id);
            entity.created = true;
            for (const key of Object.keys(op.props))
              entity.props.set(key, op.props[key]!);
            break;
          }
          case 'set':
            this.overlayEntity(op.kind, op.id).props.set(
              op.key,
              'absent' in op ? DELETED : op.value,
            );
            break;
          case 'tombstone':
            this.overlayEntity(op.kind, op.id).props.set(SYS_TOMBSTONE, true);
            break;
          case 'text': {
            const bytes = decodeBase64(op.update);
            if (!bytes) break;
            let updates = this.pendingText.get(op.id);
            if (!updates) this.pendingText.set(op.id, (updates = []));
            updates.push(bytes);
            break;
          }
        }
      }
    }
  }

  /**
   * Apply a server-driven `mutate` and publish what it changed for the
   * entities `ops` address. `'value'`: a key changed when its effective value
   * did; `'cell'`: when the server replaced its committed cell and nothing
   * pending masks it (a remote write of an equal value still counts, as a
   * Yjs update does).
   */
  private reconcile(
    provenance: SceneTransactionProvenance,
    ops: readonly DocumentOp[],
    mode: 'value' | 'cell',
    mutate: () => void,
    rebuiltBodies: ReadonlySet<string> = EMPTY_SET,
  ): void {
    interface Before {
      readonly kind: EntityKind;
      readonly id: string;
      readonly existed: boolean;
      readonly live: boolean;
      readonly incarnation: number;
      readonly values: Map<string, JsonValue | undefined>;
      readonly cells: Map<string, Cell | undefined>;
      tombstoneOp?: 'tombstone' | 'set';
      replacement?: 'fresh' | 'legacy';
    }
    const before = new Map<string, Before>();
    const text = new Set<string>();
    const touch = (kind: EntityKind, id: string): Before => {
      const key = entityKey(kind, id);
      let entry = before.get(key);
      if (!entry) {
        const existed = this.exists(kind, id);
        entry = {
          kind,
          id,
          existed,
          live: existed && this.get(kind, id, SYS_TOMBSTONE) !== true,
          incarnation: this.incarnationOf(kind, id),
          values: new Map(),
          cells: new Map(),
        };
        before.set(key, entry);
      }
      return entry;
    };
    const note = (entry: Before, key: string) => {
      if (entry.values.has(key)) return;
      entry.values.set(key, this.get(entry.kind, entry.id, key));
      entry.cells.set(key, this.committedCell(entry.kind, entry.id, key));
    };
    // What each set of the batch changed in an object value (rows), in order.
    const fieldsOf = new Map<string, Map<string, Set<string>>>();
    const running = new Map<string, JsonValue | undefined>();
    for (const op of ops) {
      if (op.op !== 'set' || mode !== 'cell') continue;
      const key = entityKey(op.kind, op.id);
      const slot = `${key}\u0001${op.key}`;
      const previous = running.has(slot)
        ? running.get(slot)
        : this.get(op.kind, op.id, op.key);
      const value = 'absent' in op ? undefined : op.value;
      running.set(slot, value);
      let fields = fieldsOf.get(key);
      if (!fields) fieldsOf.set(key, (fields = new Map()));
      let set = fields.get(op.key);
      if (!set) fields.set(op.key, (set = new Set()));
      changedFields(previous, value, set);
    }
    for (const op of ops) {
      if (op.op === 'text') {
        // A server text op changes a body only when it is another client's
        // (this client's own updates are already in its bodies).
        if (mode !== 'cell') continue;
        touch('node', op.id);
        text.add(op.id);
        continue;
      }
      const entry = touch(op.kind, op.id);
      if (op.op === 'tombstone') entry.tombstoneOp = 'tombstone';
      else if (op.op === 'set' && op.key === SYS_TOMBSTONE) {
        if ('absent' in op) {
          if (entry.tombstoneOp === 'set') entry.replacement = 'fresh';
          else if (entry.tombstoneOp === 'tombstone' && entry.live)
            entry.replacement ??= 'legacy';
        } else if (op.value === true) entry.tombstoneOp = 'set';
      }
      if (op.op === 'create') {
        for (const key of Object.keys(op.props)) note(entry, key);
        this.forEachProp(op.kind, op.id, (key) => note(entry, key));
        note(entry, SYS_TOMBSTONE);
      } else note(entry, op.op === 'tombstone' ? SYS_TOMBSTONE : op.key);
    }
    mutate();
    const entities = new Map<string, EntityChange>();
    for (const [key, entry] of before) {
      const existed = this.exists(entry.kind, entry.id);
      const live =
        existed && this.get(entry.kind, entry.id, SYS_TOMBSTONE) !== true;
      const change: EntityChange = {
        kind: entry.kind,
        id: entry.id,
        existedBefore: entry.existed,
        liveBefore: entry.live,
        created: !entry.existed && existed,
        removed: entry.live && !live,
        keys: new Map(),
        version: 0,
        incarnationBefore: entry.incarnation,
      };
      const opFields = fieldsOf.get(key);
      if (opFields)
        (change as { fields?: Map<string, Set<string>> }).fields = opFields;
      for (const [prop, value] of entry.values) {
        const now = this.get(entry.kind, entry.id, prop);
        const changed =
          mode === 'cell'
            ? this.committedCell(entry.kind, entry.id, prop) !==
                entry.cells.get(prop) &&
              !this.masked(entry.kind, entry.id, prop)
            : !jsonEqual(value, now);
        // A server write that left a key absent still touched the record
        // (as a received Yjs update does), unless it only acknowledged ours.
        if (
          changed &&
          (mode === 'cell' || !(value === undefined && now === undefined))
        )
          change.keys.set(prop, value);
      }
      // A fresh incarnation outlives a deletion later in the same batch.
      // Legacy delete/restore pairs identify replacements only from live to live.
      const replaced =
        mode === 'cell' &&
        change.keys.has(SYS_TOMBSTONE) &&
        (entry.replacement === 'fresh' ||
          (entry.replacement === 'legacy' && live));
      if (replaced && entry.live && live) {
        change.removed = true;
        change.keys.set(SYS_TOMBSTONE, undefined);
      }
      if (change.created || replaced)
        this.bumpIncarnation(entry.kind, entry.id);
      if (entry.kind === 'node' && change.keys.has(SYS_PLACEMENT))
        this.reindexNode(entry.id);
      if (change.created && entry.kind === 'node') this.reindexNode(entry.id);
      if (
        change.keys.size > 0 ||
        change.created ||
        entry.existed !== existed ||
        text.has(entry.id)
      )
        entities.set(key, change);
    }
    for (const nodeId of rebuiltBodies) {
      const key = entityKey('node', nodeId);
      if (entities.has(key) || !this.exists('node', nodeId)) continue;
      const live = this.isLive('node', nodeId);
      entities.set(key, {
        kind: 'node',
        id: nodeId,
        existedBefore: true,
        liveBefore: live,
        created: false,
        removed: false,
        keys: new Map(),
        version: 0,
        incarnationBefore: this.incarnationOf('node', nodeId),
      });
    }
    const textEffects = new Map<string, TextBodyEventEffect | null>();
    for (const nodeId of text)
      textEffects.set(nodeId, this.bodies.takeEffect(nodeId));
    if (entities.size === 0 && textEffects.size === 0) return;
    this.publish({
      provenance,
      entities,
      text: textEffects,
      rebuiltBodies,
      ops,
    });
  }

  private masked(kind: EntityKind, id: string, key: string): boolean {
    const entity = this.overlay[kind].get(id);
    return entity !== undefined && (entity.props.has(key) || entity.created);
  }

  private publish(change: DocumentChange): void {
    this.publishQueue.push(change);
    if (this.publishing) return;
    this.publishing = true;
    try {
      while (this.publishQueue.length > 0) {
        const next = this.publishQueue.shift()!;
        for (const listener of [...this.listeners]) listener(next);
        for (const listener of [...this.afterListeners]) listener(next);
      }
    } finally {
      this.publishing = false;
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.ledgerListeners.clear();
    this.listeners.clear();
    this.afterListeners.clear();
    this.bodies.dispose();
    this.cacheScope.dispose();
  }
}

/** See {@link CompactDocument.cursor}. */
export class PropertyCursor {
  private readonly committed: ReadonlyMap<string, Cell> | null;
  private readonly overlay: ReadonlyMap<string, OverlayValue> | null;
  private readonly created: boolean;

  constructor(
    committed: ReadonlyMap<string, Cell> | null,
    overlay: ReadonlyMap<string, OverlayValue> | null,
    created: boolean,
  ) {
    this.committed = committed;
    this.overlay = overlay;
    this.created = created;
  }

  get(key: string): JsonValue | undefined {
    if (this.overlay) {
      const value = this.overlay.get(key);
      if (value !== undefined) return value === DELETED ? undefined : value;
      if (this.created) return undefined;
    }
    return this.committed?.get(key)?.value;
  }

  forEach(fn: (key: string, value: JsonValue) => void): void {
    if (this.committed) {
      for (const [key, cell] of this.committed) {
        const over = this.overlay?.get(key);
        if (over !== undefined) {
          if (over !== DELETED) fn(key, over);
          continue;
        }
        if (cell.value !== undefined) fn(key, cell.value);
      }
    }
    if (this.overlay) {
      for (const [key, value] of this.overlay) {
        if (value === DELETED) continue;
        if (this.committed?.has(key)) continue;
        fn(key, value);
      }
    }
  }
}

const EMPTY_JOURNAL: readonly JournalEntry[] = [];

const foldRevision = (chain: string, opId: string): string =>
  sha256(`${chain}\u0000${opId}`);
const EMPTY_SET: ReadonlySet<string> = new Set();

function emptyOverlay(): Record<EntityKind, Map<string, OverlayEntity>> {
  return {
    node: new Map(),
    page: new Map(),
    pageGroup: new Map(),
    tokenSet: new Map(),
    token: new Map(),
    theme: new Map(),
    themeGroup: new Map(),
    meta: new Map(),
    program: new Map(),
  };
}
