/**
 * What a pairing REMEMBERS: the durable half of canvas sync.
 *
 * A pairing that only lives in memory is a pairing that dies with the
 * application. Reopening Crystal would then leave the designer with two pages
 * that were built from each other and no correspondence between them — and the
 * only way back is to adopt one side again, which rebuilds a page that did not
 * need rebuilding. So the correspondence is written into the document.
 *
 * ## What is stored, and what deliberately is not
 *
 * STORED: which FILE is bound to which, whether the pairing is paused, when this
 * document last moved, the identity mapping for pages AND nodes, and — per node —
 * whether each destination holds its current state.
 *
 * The PAGE mapping is the half that cannot be re-derived by any other means, and
 * it is the reason this record earns its keep twice over. A node's counterpart
 * could in principle be guessed at badly; a page's could not be guessed at all
 * without matching names, and `Page 1` exists in every file. Reopening Crystal
 * without the page mapping would leave two files whose pages were built from each
 * other with no way back except adopting one side — which rebuilds every page
 * that did not need rebuilding.
 *
 * NOT STORED: the baseline. It is re-established by a full page read when a
 * client reconnects, exactly as a first connection already does, and it would
 * otherwise be a second copy of every carried property of every node living
 * inside the document it describes. Not stored either: any list of operations.
 * This record says what still needs attention; it is not a replay log, and
 * reconciliation stays state-based so that a long gap converges in one pass
 * instead of replaying stale edits onto a document that moved on.
 *
 * NOT STORED, and this one is a rule rather than an optimisation: **the session
 * token**. A workspace document is a collaborative, synchronized artifact — a
 * credential written into it travels to everyone who can open it. Reconnecting
 * after an application restart therefore costs one fresh pairing code, and the
 * pairing itself — the mapping, the record, the page binding — is what survives.
 *
 * ## Untrusted input
 *
 * A record read back is untrusted: it may come from persistence, from another
 * build, or from a collaborator. {@link parseStoredPairing} is the only
 * supported way to turn a stored value into a {@link StoredPairing}, and it
 * refuses rather than repairs.
 */

/** Most nodes one stored record may name — the same ceiling a file report has. */
export const MAX_RECORD_NODES = 10_000;
/** Most pages one stored record may name — the same ceiling a file report has. */
export const MAX_RECORD_PAGES = 1_000;
/** Longest accepted identifier inside a record. */
export const MAX_RECORD_TEXT_LENGTH = 512;

/**
 * The schema of a stored record. Bumped when an older one can no longer be read.
 *
 * `2` is the file-level shape: a pairing binds two FILES, so the record binds a
 * Crystal document to a client file and carries a page mapping beside the node
 * one. A version-1 record is refused rather than migrated — it names ONE page on
 * each side, and there is no honest way to turn that into a file pairing without
 * deciding what the file's other pages correspond to, which is exactly the guess
 * page identity exists to avoid. The cost of refusing is one fresh pairing; the
 * cost of guessing would be a page's worth of work in the wrong place.
 */
export const STORED_PAIRING_VERSION = 2;

/** Version of the parents-first create-seat ordering stored by the pairing. */
export const CURRENT_SEAT_ORDER_VERSION = 2;

/**
 * What each destination holds of one Crystal node.
 *
 * `isSynchronized` is an OBJECT from the very first commit, even though exactly
 * one destination exists today: a second one is then a new key rather than a
 * migration of everything already written. The key names a DESTINATION — the
 * host profile the client declared when it said hello — rather than describing
 * the wire, which is the one place in this package where naming a particular
 * design tool is right. Today the only key ever written is `figma`.
 *
 * `false` means the destination does not hold what this document now holds, and
 * that is the whole of what "needs attention" means here. It is derived from
 * state every pass, never accumulated: a node drops out of synchronization
 * because the two pages differ, and comes back because they stopped differing.
 */
export interface NodeSyncState {
  readonly isSynchronized: Readonly<Record<string, boolean>>;
  /**
   * When this node's synchronization was last decided, in milliseconds.
   *
   * Deliberately the moment of the DECISION rather than the moment of the write,
   * so a node that has been in agreement for an hour keeps saying so instead of
   * looking as though it was just checked.
   */
  readonly syncedAt: number;
}

/** One pairing, as the document remembers it. */
export interface StoredPairing {
  readonly version: number;
  /** Missing on legacy v2 records; normalized to `1` by the parser. */
  readonly seatOrderVersion: 1 | typeof CURRENT_SEAT_ORDER_VERSION;
  /** The Crystal document this pairing binds. */
  readonly documentId: string;
  /** The destination — the client's declared host profile. */
  readonly target: string;
  /** The client's own file identity. */
  readonly fileKey: string;
  readonly fileName: string;
  /**
   * The way BACK to that file, or `null` when the client could not name one.
   *
   * Neither field above is an address. `fileKey` is whatever the client uses
   * internally — `figma.root.id`, which is `0:0` in every Figma file — and a
   * name is not a location. This is what makes returning to a pairing a click,
   * and it is stored beside the pairing precisely so that UNPAIRING takes it:
   * forgetting the correspondence and keeping a link back to the file would be a
   * pairing outliving itself in the one way a designer would notice.
   *
   * Always a URL THIS side built, never the one the client sent — see
   * `parseFileLink`. `null` is the ordinary case rather than a failure: a client
   * only sends a link when its host will tell it where its own file lives.
   */
  readonly fileUrl: string | null;
  /** A paused pairing reads and writes nothing until it is resumed. */
  readonly paused: boolean;
  /**
   * When this document last MOVED.
   *
   * Carried across a restart on purpose. Resetting it to "now" on reopening
   * would make Crystal the later hand in every simultaneous-edit tie, so a
   * restart would quietly win arguments it had no part in.
   */
  readonly documentChangedAt: number;
  /** Sync key → the client's node id. */
  readonly clientOfSync: Readonly<Record<string, string>>;
  /** Sync key → this document's node id. */
  readonly documentOfSync: Readonly<Record<string, string>>;
  /**
   * Page sync key → the client's page id, and the same for this document.
   *
   * The half nothing else can rebuild. Node correspondence could at least be
   * re-established by adopting one side; page correspondence could not be
   * re-established at all without matching pages by NAME, and that is the one
   * rule this feature does not have.
   */
  readonly clientPageOfSync: Readonly<Record<string, string>>;
  readonly documentPageOfSync: Readonly<Record<string, string>>;
  /** Document node id → what each destination holds of it. */
  readonly nodes: Readonly<Record<string, NodeSyncState>>;
}

/**
 * Where one pairing is filed.
 *
 * A Crystal document holds one pairing per destination, so the key is both.
 * Keying by the client's file instead would let two Crystal documents claim the
 * same one, and keying by the document alone would make a second destination
 * impossible without a migration — the exact thing `isSynchronized`'s shape is
 * chosen to avoid.
 */
export function pairingRecordKey(documentId: string, target: string): string {
  // Both halves are escaped before they are joined. The destination is a name a
  // CLIENT chose, so a key built by plain concatenation could be made to collide
  // with another pairing's simply by putting the separator in it.
  return `${encodeURIComponent(documentId)} ${encodeURIComponent(target)}`;
}

/**
 * A place to keep pairing records — implemented by the workspace document, and
 * by a plain map in a test.
 *
 * Values are JSON and are NOT validated by the store: it is a place to put
 * things, and the schema belongs here. Structural on purpose, so the workspace's
 * own store can be handed over with no adapter between.
 *
 * The implementation MUST keep records outside the undo scope. `@repo/workspace`
 * says why at the root it stores them in; the short version is that undoing a
 * design change must not also undo the record that the change had been
 * synchronized.
 */
export interface SyncRecordStore {
  read(): ReadonlyMap<string, unknown>;
  write(key: string, record: unknown): void;
  forget(key: string): void;
}

/** A store with no document behind it. For tests, and for nothing else. */
export function createMemorySyncRecordStore(): SyncRecordStore {
  const records = new Map<string, unknown>();
  return {
    read: () => new Map(records),
    write: (key, record) => {
      records.set(key, record);
    },
    forget: (key) => {
      records.delete(key);
    },
  };
}

// ---------------------------------------------------------------------------
// Parsing. A stored record is untrusted input; everything below refuses rather
// than repairs, and a refusal is `null` rather than a throw so one unreadable
// record cannot take the whole restore down with it.
//
// Every dictionary below is therefore built with `Object.fromEntries` rather
// than accumulated into `{}` with a computed assignment. The key comes off a
// document a teammate can write, `__proto__` is an ordinary key there, and
// assigning it invokes `Object.prototype`'s setter instead of adding a member —
// so the entry disappears from `Object.keys` and, where the value is an object,
// takes the accumulator's prototype with it. Silently: a node's sync state read
// back as absent is re-sent for ever, and a lost identity mapping means the node
// is rebuilt as a duplicate on the far side. `fromEntries` DEFINES each member,
// so a key named `__proto__` stays a key.
// ---------------------------------------------------------------------------

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.length <= MAX_RECORD_TEXT_LENGTH ? value : null;

const finite = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

function stringMap(value: unknown, limit: number): Readonly<Record<string, string>> | null {
  if (!isObject(value)) return null;
  const entries = Object.entries(value);
  if (entries.length > limit) return null;
  const result: [string, string][] = [];
  for (const [key, entry] of entries) {
    if (text(key) === null) return null;
    const mapped = text(entry);
    if (mapped === null) return null;
    result.push([key, mapped]);
  }
  return Object.fromEntries(result);
}

function nodeSyncState(value: unknown): NodeSyncState | null {
  if (!isObject(value)) return null;
  const syncedAt = finite(value.syncedAt);
  if (syncedAt === null || !isObject(value.isSynchronized)) return null;
  const isSynchronized: [string, boolean][] = [];
  for (const [target, held] of Object.entries(value.isSynchronized)) {
    if (text(target) === null || typeof held !== 'boolean') return null;
    isSynchronized.push([target, held]);
  }
  return { isSynchronized: Object.fromEntries(isSynchronized), syncedAt };
}

/** One stored value as a record, or `null` when it cannot be read as one. */
export function parseStoredPairing(value: unknown): StoredPairing | null {
  if (!isObject(value)) return null;
  if (value.version !== STORED_PAIRING_VERSION) return null;
  const seatOrderVersion = value.seatOrderVersion === undefined ? 1 : value.seatOrderVersion;
  if (seatOrderVersion !== 1 && seatOrderVersion !== CURRENT_SEAT_ORDER_VERSION) return null;

  const documentId = text(value.documentId);
  const target = text(value.target);
  const fileKey = text(value.fileKey);
  const fileName = text(value.fileName);
  const documentChangedAt = finite(value.documentChangedAt);
  if (
    documentId === null ||
    target === null ||
    fileKey === null ||
    fileName === null ||
    documentChangedAt === null ||
    typeof value.paused !== 'boolean'
  ) {
    return null;
  }

  // A record written before pairings remembered a link has no `fileUrl`, and
  // reading that as "no link known" is not a repair — it is exactly true of such
  // a record. The distinction from the version-1 refusal above matters and is
  // the reason this is not a version bump: refusing v1 avoided a GUESS about
  // what a file's other pages corresponded to, and there is nothing to guess
  // here. The pairing keeps working; the button is simply not offered until the
  // client next says where its file is.
  //
  // A link that is PRESENT and unreadable is a different matter, and it is
  // dropped rather than refused: it is decoration on a pairing that is otherwise
  // whole, and losing the whole correspondence — every page mapping in it — over
  // a bad URL would be a far worse trade than losing a button. `storedFileLink`
  // checks it again at the point of use, so nothing downstream depends on this
  // being the only door.
  const fileUrl = value.fileUrl === undefined || value.fileUrl === null ? null : text(value.fileUrl);

  // Two dictionaries of the same mapping, each bounded by its own ceiling.
  const clientOfSync = stringMap(value.clientOfSync, MAX_RECORD_NODES);
  const documentOfSync = stringMap(value.documentOfSync, MAX_RECORD_NODES);
  if (clientOfSync === null || documentOfSync === null) return null;
  const clientPageOfSync = stringMap(value.clientPageOfSync, MAX_RECORD_PAGES);
  const documentPageOfSync = stringMap(value.documentPageOfSync, MAX_RECORD_PAGES);
  if (clientPageOfSync === null || documentPageOfSync === null) return null;

  if (!isObject(value.nodes)) return null;
  const nodeEntries = Object.entries(value.nodes);
  if (nodeEntries.length > MAX_RECORD_NODES) return null;
  const nodeStates: [string, NodeSyncState][] = [];
  for (const [nodeId, entry] of nodeEntries) {
    if (text(nodeId) === null) return null;
    const state = nodeSyncState(entry);
    if (state === null) return null;
    nodeStates.push([nodeId, state]);
  }
  const nodes = Object.fromEntries(nodeStates);

  return {
    version: STORED_PAIRING_VERSION,
    seatOrderVersion,
    documentId,
    target,
    fileKey,
    fileName,
    fileUrl,
    paused: value.paused,
    documentChangedAt,
    clientOfSync,
    documentOfSync,
    clientPageOfSync,
    documentPageOfSync,
    nodes,
  };
}

/** Every readable record a store holds, in no particular order. */
export function readStoredPairings(store: SyncRecordStore): readonly StoredPairing[] {
  const stored: StoredPairing[] = [];
  for (const value of store.read().values()) {
    const record = parseStoredPairing(value);
    // An unreadable record is skipped rather than thrown on: one record written
    // by a future build must not stop this one from opening a document.
    if (record !== null) stored.push(record);
  }
  return stored;
}
