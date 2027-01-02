import * as Y from 'yjs';
import {
  activeTransaction,
  keepRepeatedFormats,
} from '../crdt/yjsTransactions';
import {
  hydrateTextFragment,
  textFragmentToPmJson,
  type TextDocJson,
} from '../nodes/text/textDocFragment';
import {
  captureTextRange,
  resolvePinnedTextRange,
} from '../nodes/text/textRange';
import {
  INSTANCE_OVERRIDES_RANGE_ANCHOR_PREFIX,
  TEXT_BODY,
  TEXT_DOC,
  VALUE_SOURCES_RANGE_ANCHOR_PREFIX,
} from './keys';
import {
  addTextBodyEvent,
  createTextBodyEventEffect,
  type TextBodyEventEffect,
} from './textBodyEvents';

/**
 * Text bodies as documents of their own.
 *
 * A text node's rich-text body is a `Y.XmlFragment` (named
 * {@link TEXT_BODY_FRAGMENT}) in a Y.Doc that belongs to that body alone. The
 * rest of the node stays in the workspace document, and so does the body's
 * TRANSPORT: the node map holds, under {@link TEXT_BODY}, the ordered log of
 * Yjs updates the body document has produced (`Y.Array<Uint8Array>`, the
 * CARRIER). Persistence, the realtime channel, snapshots and the server's
 * op-log therefore carry bodies exactly as they carry every other node
 * write, with no protocol change; every peer rebuilds the same body document
 * from the same log. (Yjs subdocuments were rejected: a subdocument's content
 * is not part of its parent's updates, so neither y-indexeddb nor the
 * update channel nor a snapshot would carry it.) Under the compact store each
 * log entry becomes one `text(nodeId, update)` op unchanged.
 *
 * The store, one per workspace Y.Doc ({@link textBodyStoreFor}), owns the
 * live body documents:
 *
 * - LAZY: a body document is built from its carrier the first time anyone
 *   reads or edits it, then follows the carrier (entries appended by peers,
 *   by undo, by a page clone) as they arrive.
 * - FORWARDING: every change made to a body document locally (an edit
 *   through {@link TextBodyStore.edit}, the text editor's `ySyncPlugin`, an
 *   undo of a body change) is appended to its carrier inside the workspace
 *   transaction that is open (or one opened with the body transaction's own
 *   origin), so undo grouping, edit authority and change classification see
 *   the same origin a nested body write always carried.
 * - FACTS: what each change did (content / formats) is kept per body until
 *   the scene graph publishes the carrier change, so a body edit reports the
 *   same `textBody` change fact a nested body edit always did.
 * - LIFECYCLE follows the carrier, which lives in the node map: deleting the
 *   node deletes it, undoing that restores a copy of the same log, a page
 *   clone copies it, so the rebuilt document has the same item ids and every
 *   Yjs relative position into the body (presence, colour-range anchors,
 *   recorded text history) keeps resolving.
 *
 * A legacy node keeps its body nested under {@link TEXT_DOC} and is read in
 * place; {@link convertLegacyTextBody} moves it into a body document on its
 * first write.
 */

/** Fragment name of a body document's one root. */
export const TEXT_BODY_FRAGMENT = 'text-doc';

export type TextBodyCarrier = Y.Array<Uint8Array>;

/**
 * Origin of a legacy body's conversion made ahead of an edit (an editor about
 * to bind). Untracked by history: moving storage is not an action.
 */
export const TEXT_BODY_MIGRATION_ORIGIN: object = Object.freeze({
  kind: 'text-body-migration',
});

/** Updates applied INTO a body document by the store (never forwarded). */
const APPLIED = Symbol('text-body.applied');

/** A body change in its own document's clock space (see `crdt/yjsHistory`). */
export interface TextBodyChange {
  readonly insertions: DeleteSet;
  readonly deletions: DeleteSet;
}
type DeleteSet = ReturnType<typeof Y.createDeleteSet>;

interface TextBody {
  readonly doc: Y.Doc;
  readonly fragment: Y.XmlFragment;
  carrier: TextBodyCarrier;
  /** The entry the body began with; a replacement carrier starting with the
   * same bytes (a concurrent identical conversion) is the same body. */
  first: Uint8Array | undefined;
  /** Entries already integrated into `doc`, by identity. */
  readonly applied: WeakSet<Uint8Array>;
  /** What changed since the scene graph last published this body. */
  effect: TextBodyEventEffect | null;
  unobserve: () => void;
}

let bodyGuid = 0;

function sameBytes(a: Uint8Array | undefined, b: Uint8Array | undefined) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1)
    if (a[index] !== b[index]) return false;
  return true;
}

/** Is `value` a body carrier: the `Y.Array` stored under {@link TEXT_BODY}? */
export function isTextBodyCarrier(value: unknown): value is TextBodyCarrier {
  return (
    value instanceof Y.Array && (value._item?.parentSub ?? null) === TEXT_BODY
  );
}

/** Is `item` one entry of a body carrier? */
export function isTextBodyEntry(item: Y.Item): boolean {
  return (
    item.content instanceof Y.ContentBinary && isTextBodyCarrier(item.parent)
  );
}

/** The body change one carrier entry describes. */
export function textBodyChangeOfUpdate(update: Uint8Array): TextBodyChange {
  const { structs, ds } = Y.decodeUpdate(update);
  const insertions = Y.createDeleteSet();
  for (const struct of structs) {
    if (!(struct instanceof Y.Item) && !(struct instanceof Y.GC)) continue;
    let ranges = insertions.clients.get(struct.id.client);
    if (!ranges) insertions.clients.set(struct.id.client, (ranges = []));
    ranges.push({ clock: struct.id.clock, len: struct.length } as never);
  }
  return { insertions, deletions: ds as DeleteSet };
}

/** Merge consecutive changes of one body. */
export function mergeTextBodyChanges(
  changes: readonly TextBodyChange[],
): TextBodyChange {
  return {
    insertions: Y.mergeDeleteSets(changes.map((c) => copy(c.insertions))),
    deletions: Y.mergeDeleteSets(changes.map((c) => copy(c.deletions))),
  };
}

function copy(ds: DeleteSet): DeleteSet {
  const out = Y.createDeleteSet();
  ds.clients.forEach((ranges, client) => {
    out.clients.set(
      client,
      (ranges as { clock: number; len: number }[]).map(
        ({ clock, len }) => ({ clock, len }) as never,
      ),
    );
  });
  return out;
}

/** Replace a body's content with `json` in place (observers keep firing). */
export function replaceTextBodyContent(
  fragment: Y.XmlFragment,
  json: TextDocJson,
): void {
  while (fragment.length > 0) fragment.delete(0, 1);
  hydrateTextFragment(fragment, json);
}

/** Encode a fresh body holding `json` as its first update (one carrier
 * entry; under the compact store, the node's first `text` op). */
export function initialTextBodyUpdate(
  json: TextDocJson,
  clientID?: number,
): Uint8Array {
  return initialEntry(json, clientID);
}

/** Encode a fresh body holding `json` as one carrier entry. */
function initialEntry(json: TextDocJson, clientID?: number): Uint8Array {
  return seedBody(json, clientID).entry;
}

type Seed = { readonly doc: Y.Doc; readonly entry: Uint8Array };

function seedBody(json: TextDocJson, clientID?: number): Seed {
  const doc = new Y.Doc({ gc: false, guid: `text-body-seed-${++bodyGuid}` });
  if (clientID !== undefined) doc.clientID = clientID;
  hydrateTextFragment(doc.getXmlFragment(TEXT_BODY_FRAGMENT), json);
  return { doc, entry: Y.encodeStateAsUpdate(doc) };
}

/** Estimated heap bytes of the seeds kept at once (see {@link seedCost}). */
export const MAX_SEEDED_BODY_BYTES = 4 * 1024 * 1024;

/** A seed's heap estimate: ~6 KiB measured per document, plus its entry, text and structs (≤4× the entry). */
export function seedCost(entryBytes: number): number {
  return 8 * 1024 + 4 * entryBytes;
}

/** Holds no seed and no carrier, so the keeping order retains nothing. */
type SeedSlot = {
  readonly carrier: WeakRef<TextBodyCarrier>;
  readonly cost: number;
};

/**
 * The document a new carrier's one entry was encoded from: exactly the body
 * a store would rebuild from that entry, so its first read takes it instead
 * of integrating the entry again (a large paste or import reads every text
 * body it wrote). Owner: the carrier (weak), so a closed document's unread
 * seeds go with it; taken by the first read. Capacity:
 * {@link MAX_SEEDED_BODY_BYTES} of {@link seedCost}, the oldest seed dropped
 * first (its first read then integrates the entry).
 */
const seededBodies = new WeakMap<
  TextBodyCarrier,
  { readonly seed: Seed; readonly slot: SeedSlot }
>();
const seedOrder = new Set<SeedSlot>();
const collectedSeeds = new FinalizationRegistry<SeedSlot>(releaseSlot);
let seededBytes = 0;

function releaseSlot(slot: SeedSlot): void {
  if (seedOrder.delete(slot)) seededBytes -= slot.cost;
}

function keepSeed(carrier: TextBodyCarrier, seed: Seed): void {
  const slot: SeedSlot = {
    carrier: new WeakRef(carrier),
    cost: seedCost(seed.entry.byteLength),
  };
  seededBodies.set(carrier, { seed, slot });
  seedOrder.add(slot);
  collectedSeeds.register(carrier, slot, slot);
  seededBytes += slot.cost;
  for (const oldest of seedOrder) {
    if (seededBytes <= MAX_SEEDED_BODY_BYTES) break;
    const kept = oldest.carrier.deref();
    if (kept !== undefined) seededBodies.delete(kept);
    collectedSeeds.unregister(oldest);
    releaseSlot(oldest);
  }
}

function takeSeed(carrier: TextBodyCarrier): Seed | undefined {
  const kept = seededBodies.get(carrier);
  if (kept === undefined) return undefined;
  seededBodies.delete(carrier);
  collectedSeeds.unregister(kept.slot);
  releaseSlot(kept.slot);
  return kept.seed;
}

/** A client id reserved for converting one legacy node: the same node
 * converts to the same bytes on every peer. Never used for an edit. */
export function conversionClientId(nodeId: string): number {
  let hash = 2166136261;
  for (let index = 0; index < nodeId.length; index += 1)
    hash = Math.imul(hash ^ nodeId.charCodeAt(index), 16777619);
  return hash >>> 0 || 1;
}

/** A detached carrier holding a new body with `json` (attach it under
 * {@link TEXT_BODY}). */
export function createTextBodyCarrier(
  json: TextDocJson,
  /** The writing peer's client id (its workspace document's). */
  clientID?: number,
): TextBodyCarrier {
  const carrier = new Y.Array<Uint8Array>();
  const seed = seedBody(json, clientID);
  carrier.push([seed.entry]);
  keepSeed(carrier, seed);
  return carrier;
}

/** A detached carrier holding exactly the body behind `source`'s entries. */
export function copyTextBodyCarrier(source: TextBodyCarrier): TextBodyCarrier {
  const carrier = new Y.Array<Uint8Array>();
  const entries = source.toArray();
  if (entries.length > 0)
    carrier.push([
      entries.length === 1 ? entries[0]! : Y.mergeUpdates(entries),
    ]);
  return carrier;
}

/**
 * Revert one recorded change on a body document by a Yjs undo scoped to its
 * fragment; true when anything changed. Shared by the workspace-carrier store
 * and the compact store's per-node bodies.
 */
export function revertTextBodyChange(
  fragment: Y.XmlFragment,
  change: TextBodyChange,
): boolean {
  const manager = new Y.UndoManager(fragment, {
    trackedOrigins: new Set(),
    captureTimeout: 0,
  });
  try {
    manager.undoStack.push({
      insertions: copy(change.insertions),
      deletions: copy(change.deletions),
      meta: new Map(),
    } as never);
    return manager.undo() !== null;
  } finally {
    manager.undoStack.length = 0;
    manager.redoStack.length = 0;
    manager.destroy();
  }
}

/** Does any content `change` inserted still exist in `doc`? */
export function textBodyChangeIsLive(
  doc: Y.Doc,
  change: TextBodyChange,
): boolean {
  const store = doc.store;
  let live = false;
  change.insertions.clients.forEach((ranges, client) => {
    if (live) return;
    const structs = store.clients.get(client);
    if (!structs) return;
    for (const { clock, len } of ranges as { clock: number; len: number }[]) {
      for (const struct of structs) {
        if (struct.id.clock + struct.length <= clock) continue;
        if (struct.id.clock >= clock + len) break;
        if (struct instanceof Y.Item && !struct.deleted) {
          live = true;
          return;
        }
      }
    }
  });
  return live;
}

const EXTERNAL_TEXT_BODY: unique symbol = Symbol('external-text-body');

/**
 * A text body held OUTSIDE the node's storage: the compact store keeps each
 * body as its own document and hands the node reader this handle under
 * {@link TEXT_BODY} instead of a carrier. `fragment()` is the live body.
 */
export interface ExternalTextBody {
  readonly [EXTERNAL_TEXT_BODY]: true;
  fragment(): Y.XmlFragment;
}

export function externalTextBody(
  fragment: () => Y.XmlFragment,
): ExternalTextBody {
  return { [EXTERNAL_TEXT_BODY]: true, fragment };
}

export function isExternalTextBody(value: unknown): value is ExternalTextBody {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Partial<ExternalTextBody>)[EXTERNAL_TEXT_BODY] === true
  );
}

export class TextBodyStore {
  /** Owner: the carrier (weak). A body lives as long as its carrier; a
   * removed node's body goes with its node. Capacity: one per live carrier
   * anybody read. */
  private readonly bodies = new WeakMap<TextBodyCarrier, TextBody>();
  /** Last body seen per node map (weak), for a carrier replaced by an
   * identical conversion. */
  private readonly byNode = new WeakMap<Y.Map<unknown>, TextBody>();
  private disposed = false;

  readonly ydoc: Y.Doc;

  constructor(ydoc: Y.Doc) {
    this.ydoc = ydoc;
  }

  /** The live fragment of a carrier's body. */
  fragment(carrier: TextBodyCarrier): Y.XmlFragment {
    return this.body(carrier).fragment;
  }

  /** The body document behind a carrier. */
  bodyDoc(carrier: TextBodyCarrier): Y.Doc {
    return this.body(carrier).doc;
  }

  /**
   * Edit a body in one body transaction. Its update is appended to the
   * carrier inside the workspace transaction that is open, or one opened
   * with `origin`.
   */
  edit(
    carrier: TextBodyCarrier,
    fn: (fragment: Y.XmlFragment) => void,
    origin: unknown,
  ): void {
    const body = this.body(carrier);
    const open = activeTransaction(this.ydoc);
    body.doc.transact(() => fn(body.fragment), open ? open.origin : origin);
  }

  /** What changed in this body since the last call (for change facts);
   * `null` when nothing is known (the body was never materialized). */
  takeEffect(carrier: TextBodyCarrier): TextBodyEventEffect | null {
    const body = this.bodies.get(carrier);
    if (!body) return null;
    const effect = body.effect;
    body.effect = null;
    return effect;
  }

  /** Revert one recorded change on its body; true when anything changed.
   * The revert is appended to the carrier like any local body change. */
  revert(carrier: TextBodyCarrier, change: TextBodyChange): boolean {
    return revertTextBodyChange(this.body(carrier).fragment, change);
  }

  /** Does any content `change` inserted still exist in its body? */
  changeIsLive(carrier: TextBodyCarrier, change: TextBodyChange): boolean {
    return textBodyChangeIsLive(this.body(carrier).doc, change);
  }

  /**
   * The node's carrier was set: when it replaces the carrier of a body this
   * store already holds and begins with the same bytes (two peers converted
   * the same legacy body at once), the existing body follows it at once, so
   * an editor bound to it keeps working and nothing written into it is lost.
   */
  followCarrier(yNode: Y.Map<unknown>): void {
    const previous = this.byNode.get(yNode);
    const carrier = yNode.get(TEXT_BODY);
    if (
      !previous ||
      !isTextBodyCarrier(carrier) ||
      previous.carrier === carrier ||
      this.bodies.has(carrier) ||
      !sameBytes(previous.first, carrier.get(0))
    )
      return;
    this.adopt(previous, carrier);
  }

  /** Stop forwarding; bodies are released with their carriers. */
  dispose(): void {
    this.disposed = true;
    if (stores.get(this.ydoc) === this) stores.delete(this.ydoc);
  }

  // --- Internals ---

  private body(carrier: TextBodyCarrier): TextBody {
    const known = this.bodies.get(carrier);
    if (known) return known;
    const entries = carrier.toArray();
    const node = nodeOf(carrier);
    const previous = node ? this.byNode.get(node) : undefined;
    if (
      previous &&
      previous.carrier !== carrier &&
      sameBytes(previous.first, entries[0])
    ) {
      this.adopt(previous, carrier);
      return previous;
    }
    const seed = takeSeed(carrier);
    // Seeded: the carrier still holds exactly the entry it was created with.
    const seeded =
      seed !== undefined &&
      entries.length === 1 &&
      sameBytes(entries[0], seed.entry);
    const doc = seeded
      ? seed.doc
      : new Y.Doc({ gc: false, guid: `text-body-${++bodyGuid}` });
    keepRepeatedFormats(doc);
    // A body document writes as the peer that holds it: the workspace
    // document's client id is unique to this peer's session, and one peer
    // never holds two live documents of the same body (a replacement carrier
    // is followed, never materialized beside its body).
    doc.clientID = this.ydoc.clientID;
    doc.on('beforeTransaction', (transaction: Y.Transaction) => {
      // Follow the workspace document if it had to change its id.
      if (transaction.local && doc.clientID !== this.ydoc.clientID)
        doc.clientID = this.ydoc.clientID;
    });
    const fragment = doc.getXmlFragment(TEXT_BODY_FRAGMENT);
    const body: TextBody = {
      doc,
      fragment,
      carrier,
      first: entries[0],
      applied: new WeakSet(),
      effect: null,
      unobserve: () => {},
    };
    if (entries.length > 0 && !seeded)
      integrate(
        doc,
        entries.length === 1 ? entries[0]! : Y.mergeUpdates(entries),
      );
    for (const entry of entries) body.applied.add(entry);
    fragment.observeDeep((events) => {
      const effect = (body.effect ??= createTextBodyEventEffect());
      for (const event of events)
        addTextBodyEvent(effect, event as Y.YEvent<Y.AbstractType<unknown>>);
    });
    doc.on('update', (update: Uint8Array, origin: unknown) =>
      this.forward(body, update, origin),
    );
    this.observe(body);
    this.bodies.set(carrier, body);
    if (node) this.byNode.set(node, body);
    return body;
  }

  private observe(body: TextBody): void {
    body.unobserve();
    const carrier = body.carrier;
    const handler = (event: Y.YArrayEvent<Uint8Array>) => {
      for (const item of event.changes.added) {
        for (const entry of item.content.getContent() as Uint8Array[]) {
          if (!(entry instanceof Uint8Array) || body.applied.has(entry))
            continue;
          body.applied.add(entry);
          integrate(body.doc, entry);
        }
      }
    };
    carrier.observe(handler);
    body.unobserve = () => carrier.unobserve(handler);
  }

  /** Re-key `body` to a replacement carrier that began with the same bytes:
   * take the replacement's entries and give it whatever only this body has. */
  private adopt(body: TextBody, carrier: TextBodyCarrier): void {
    const entries = carrier.toArray();
    for (const entry of entries) {
      if (body.applied.has(entry)) continue;
      body.applied.add(entry);
      integrate(body.doc, entry);
    }
    body.carrier = carrier;
    this.bodies.set(carrier, body);
    this.observe(body);
    const known = Y.encodeStateVectorFromUpdate(Y.mergeUpdates(entries));
    const missing = Y.encodeStateAsUpdate(body.doc, known);
    if (Y.decodeUpdate(missing).structs.length > 0) {
      body.applied.add(missing);
      this.ydoc.transact(() => carrier.push([missing]), APPLIED);
    }
  }

  private forward(body: TextBody, update: Uint8Array, origin: unknown): void {
    if (origin === APPLIED || this.disposed) return;
    let carrier: TextBodyCarrier | null = body.carrier;
    if (carrier._item?.deleted) {
      // Replaced by a concurrent identical conversion: follow it.
      const node = nodeOf(carrier);
      const current = node && !node._item?.deleted ? node.get(TEXT_BODY) : null;
      carrier = null;
      if (
        isTextBodyCarrier(current) &&
        !this.bodies.has(current) &&
        sameBytes(body.first, current.get(0))
      ) {
        this.adopt(body, current);
        carrier = current;
      }
    }
    // A removed node's body accepts edits that go nowhere, as a write into a
    // deleted nested fragment always did.
    if (carrier === null || carrier.doc !== this.ydoc) return;
    body.applied.add(update);
    const target = carrier;
    this.ydoc.transact(() => target.push([update]), origin);
  }
}

/** Never a writing client: body documents only integrate under it. */
const INTEGRATING_CLIENT = 0;

/**
 * Integrate a logged update. The log holds this peer's own earlier writes
 * too, under its own client id; integrating them while the body document
 * writes as that id would make Yjs take them for a client-id collision and
 * pick a random id. Collisions are the workspace document's to detect; the
 * `beforeTransaction` follower in `body` takes its id for the next write.
 */
function integrate(doc: Y.Doc, update: Uint8Array): void {
  const own = doc.clientID;
  doc.clientID = INTEGRATING_CLIENT;
  try {
    Y.applyUpdate(doc, update, APPLIED);
  } finally {
    doc.clientID = own;
  }
}

function nodeOf(carrier: TextBodyCarrier): Y.Map<unknown> | null {
  const parent = carrier._item?.parent;
  return parent instanceof Y.Map ? (parent as Y.Map<unknown>) : null;
}

/** Owner: the workspace Y.Doc (weak); `WorkspaceDoc` disposes it on destroy.
 * Graphs over any other Y.Doc (tests, transient scenes) get one lazily. */
const stores = new WeakMap<Y.Doc, TextBodyStore>();

/** The body store of a workspace Y.Doc. */
export function textBodyStoreFor(ydoc: Y.Doc): TextBodyStore {
  let store = stores.get(ydoc);
  if (!store) stores.set(ydoc, (store = new TextBodyStore(ydoc)));
  return store;
}

/** The fragment of a node's body: its body document, or a legacy nested one. */
export function nodeMapTextBody(
  yNode: Y.Map<unknown> | undefined,
): Y.XmlFragment | undefined {
  if (!yNode) return undefined;
  const carrier = yNode.get(TEXT_BODY);
  if (isExternalTextBody(carrier)) return carrier.fragment();
  if (isTextBodyCarrier(carrier) && carrier.doc)
    return textBodyStoreFor(carrier.doc).fragment(carrier);
  const legacy = yNode.get(TEXT_DOC);
  return legacy instanceof Y.XmlFragment ? legacy : undefined;
}

/**
 * Move a legacy nested body (`text:doc`) into a body document of its own.
 * Must run inside a transaction on the node's document. The conversion is
 * deterministic (every peer converting the same node at the same state
 * writes the same first entry) and colour-range anchors are re-anchored onto
 * the new body, keeping their range ids. Returns the new carrier, or `null`
 * when the node has no legacy body.
 */
export function convertLegacyTextBody(
  yNode: Y.Map<unknown>,
  nodeId: string,
): TextBodyCarrier | null {
  const legacy = yNode.get(TEXT_DOC);
  if (!(legacy instanceof Y.XmlFragment) || !yNode.doc) return null;
  // Resolve every anchor against the legacy body before it goes.
  const anchors: [string, { from: number; to: number }][] = [];
  for (const [key, value] of yNode.entries()) {
    if (
      typeof value !== 'string' ||
      !(
        key.startsWith(VALUE_SOURCES_RANGE_ANCHOR_PREFIX) ||
        key.startsWith(INSTANCE_OVERRIDES_RANGE_ANCHOR_PREFIX)
      )
    )
      continue;
    const resolved = resolvePinnedTextRange(legacy, {
      from: 0,
      to: 0,
      anchor: value,
    });
    if (resolved) anchors.push([key, resolved]);
  }
  const carrier = new Y.Array<Uint8Array>();
  carrier.push([
    initialEntry(textFragmentToPmJson(legacy), conversionClientId(nodeId)),
  ]);
  yNode.set(TEXT_BODY, carrier);
  const fragment = textBodyStoreFor(yNode.doc).fragment(carrier);
  for (const [key, range] of anchors) {
    const anchor = captureTextRange(fragment, range).anchor;
    if (anchor !== undefined) yNode.set(key, anchor);
  }
  yNode.delete(TEXT_DOC);
  return carrier;
}

/** The carrier stored on a node map, if any. */
export function nodeTextBodyCarrier(
  yNode: Y.Map<unknown> | undefined,
): TextBodyCarrier | undefined {
  const carrier = yNode?.get(TEXT_BODY);
  return isTextBodyCarrier(carrier) ? carrier : undefined;
}
