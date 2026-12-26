import type * as Y from 'yjs';
import { hasUnpublishedTransactions } from '../../crdt/yjsTransactions';
import {
  applyListKindToYFragment,
  applyMarkToYFragment,
  applyParagraphAttrToYFragment,
  type ListKind,
} from './markOps';
import {
  materializeTextOverrideOnYFragment,
  setPlainTextOnYFragment,
} from './plainText';
import { hydrateTextFragment, type TextDocJson } from './textDocFragment';

/**
 * A text node's rich-text BODY, as an edit sees it.
 *
 * Every write into a body goes through one of these verbs, and every body
 * write a scene graph owns goes through `SceneGraphLike.editTextBody`. That is
 * what lets the storage behind a body move (today a `Y.XmlFragment` nested in
 * the node's Y.Map, later one Y.Doc per text node) by changing the one
 * implementation that hands a handle out, rather than every site that edits.
 *
 * `fragment` is the body's current content for READ helpers that resolve a
 * position or a range against it (`resolveTextRange`,
 * `resolveTextRelativeRange`, …). Edits never go through it directly.
 */
export interface TextBodyHandle {
  readonly fragment: Y.XmlFragment;
  /** Apply an inline mark over `range` (the whole body when omitted). */
  applyMark(
    markName: string,
    value: unknown,
    options?: {
      readonly tokenRef?: string | null;
      readonly range?: { readonly from: number; readonly to: number };
    },
  ): void;
  /** Set a paragraph attribute on every paragraph `range` touches. */
  applyParagraphAttr(
    attrName: string,
    value: unknown,
    options?: {
      readonly range?: { readonly from: number; readonly to: number };
    },
  ): void;
  /** Wrap or unwrap the paragraphs `range` touches as list items. */
  applyListKind(
    kind: ListKind,
    options?: {
      readonly range?: { readonly from: number; readonly to: number };
    },
  ): void;
  /** Replace the whole body with one paragraph of plain text. */
  setPlainText(text: string): void;
  /** Replace the first text run, keeping its marks (a component TEXT value). */
  materializeTextOverride(text: string): boolean;
  /**
   * Diff `json` into the body in place. Items whose content survives keep
   * their identity, so range bindings and an open editor stay anchored.
   */
  replaceContent(json: TextDocJson): void;
}

/** Edits one body; `false` when there is no body to edit. */
export type TextBodyEditor = (edit: (body: TextBodyHandle) => void) => boolean;

function createTextBodyHandle(
  fragment: Y.XmlFragment,
  replaced?: () => void,
): TextBodyHandle {
  return {
    fragment,
    applyMark: (markName, value, options) =>
      applyMarkToYFragment(fragment, markName, value, {
        ...(options?.tokenRef !== undefined
          ? { tokenRef: options.tokenRef }
          : {}),
        ...(options?.range ? { range: { ...options.range } } : {}),
      }),
    applyParagraphAttr: (attrName, value, options) =>
      applyParagraphAttrToYFragment(
        fragment,
        attrName,
        value,
        options?.range ? { range: { ...options.range } } : {},
      ),
    applyListKind: (kind, options) =>
      applyListKindToYFragment(
        fragment,
        kind,
        options?.range ? { range: { ...options.range } } : {},
      ),
    setPlainText: (text) => {
      setPlainTextOnYFragment(fragment, text);
      replaced?.();
    },
    materializeTextOverride: (text) => {
      const changed = materializeTextOverrideOnYFragment(fragment, text);
      if (changed) replaced?.();
      return changed;
    },
    replaceContent: (json) => {
      hydrateTextFragment(fragment, json);
      replaced?.();
    },
  };
}

/**
 * Edit `fragment` through the body vocabulary and advance its revision.
 *
 * Writes run inside whatever Yjs transaction the caller has open (no
 * `transact()` of their own) so a body owned by a scene graph reports its
 * change through the graph's ordinary observer, exactly as a nested write
 * always has.
 *
 * Scene-owned bodies are edited through `SceneGraphLike.editTextBody`, never
 * through this function with a fragment read off a node. This entry point is
 * for body VALUES nobody's graph owns: a clone being materialized, an overlay
 * patch, an import draft. (And for the graph implementations themselves.)
 */
export function editDetachedTextBody(
  fragment: Y.XmlFragment,
  edit: (body: TextBodyHandle) => void,
  replaced?: () => void,
): void {
  try {
    edit(createTextBodyHandle(fragment, replaced));
  } finally {
    advanceTextBodyRevision(fragment);
  }
}

// ── Body revisions ──────────────────────────────────────────────────────────

/** One counter for every body, so a revision is never reused, not across
 * nodes, not when a node's body is replaced, not across graphs. */
let lastRevision = 0;
/** Owner: the fragment itself (weak). Valid while observed; capacity is the
 * set of live, revision-queried bodies. */
const revisions = new WeakMap<Y.XmlFragment, number>();
/** A body's revision while edited inside unpublished transactions, keyed by
 * the document's write stamp. Owner: the fragment (weak); one entry each. */
const drafts = new WeakMap<
  Y.XmlFragment,
  { stamp: string; revision: number }
>();

interface TransactionTracker {
  readonly open: Set<Y.Transaction>;
  /** Every unpublished transaction began after tracking started. */
  complete: boolean;
}
/** Owner: the document (weak); one tracker per revision-queried document. */
const trackers = new WeakMap<Y.Doc, TransactionTracker>();
/** Owner: the transaction (weak). `changed` only grows, so its size validates. */
type BodyWrite = { size: number; dirty: boolean } | 'published';
const touched = new WeakMap<Y.Transaction, WeakMap<Y.XmlFragment, BodyWrite>>();

function transactionBodies(
  tx: Y.Transaction,
): WeakMap<Y.XmlFragment, BodyWrite> {
  let bodies = touched.get(tx);
  if (!bodies) touched.set(tx, (bodies = new WeakMap()));
  return bodies;
}

function advanceTextBodyRevision(fragment: Y.XmlFragment): void {
  if (revisions.has(fragment)) revisions.set(fragment, ++lastRevision);
}

function trackerOf(doc: Y.Doc): TransactionTracker {
  let tracker = trackers.get(doc);
  if (tracker) return tracker;
  const created: TransactionTracker = {
    open: new Set(),
    complete: !hasUnpublishedTransactions(doc),
  };
  doc.on('beforeTransaction', (tx: Y.Transaction) => created.open.add(tx));
  doc.on('afterTransaction', (tx: Y.Transaction) => created.open.delete(tx));
  doc.on('afterAllTransactions', () => {
    created.complete = true;
  });
  trackers.set(doc, (tracker = created));
  return tracker;
}

/** Did this transaction write inside the body without publishing its revision yet? */
function hasUnpublishedBodyWrite(
  tx: Y.Transaction,
  fragment: Y.XmlFragment,
): boolean {
  const byFragment = transactionBodies(tx);
  const known = byFragment.get(fragment);
  if (known === 'published') return false;
  if (known && (known.dirty || known.size === tx.changed.size))
    return known.dirty;
  let dirty = false;
  for (const type of tx.changed.keys()) {
    for (let at = type as unknown as Y.AbstractType<unknown> | null; at;) {
      if (at === (fragment as Y.AbstractType<unknown>)) dirty = true;
      const parent: unknown = at._item?.parent;
      at = dirty ? null : ((parent as Y.AbstractType<unknown> | null) ?? null);
    }
    if (dirty) break;
  }
  byFragment.set(fragment, { size: tx.changed.size, dirty });
  return dirty;
}

/** Any write in the document's open transactions moves a clock or a delete set. */
function writeStamp(doc: Y.Doc, open: Iterable<Y.Transaction>): string {
  let clocks = 0;
  for (const structs of doc.store.clients.values()) {
    const last = structs[structs.length - 1];
    if (last) clocks += last.id.clock + last.length;
  }
  let deletions = 0;
  for (const tx of open)
    for (const ranges of tx.deleteSet.clients.values())
      deletions += ranges.length;
  return `${clocks}:${deletions}`;
}

/** A body untouched by the open transactions keeps its revision; an edited one
 * gets one that holds until the next write. */
function unpublishedRevision(
  fragment: Y.XmlFragment,
  doc: Y.Doc,
  known: number,
): number {
  const tracker = trackerOf(doc);
  if (tracker.complete) {
    let dirty = false;
    for (const tx of tracker.open)
      if (hasUnpublishedBodyWrite(tx, fragment)) {
        dirty = true;
        break;
      }
    if (!dirty) return known;
  }
  const stamp = writeStamp(doc, tracker.open);
  const draft = drafts.get(fragment);
  if (draft?.stamp === stamp) return draft.revision;
  const revision = ++lastRevision;
  drafts.set(fragment, { stamp, revision });
  return revision;
}

/**
 * The current REVISION of a body: a number that changes whenever its content
 * changes, from any writer (an edit, the text editor's sync, undo, a remote
 * update) and that no other body or earlier state of this one ever had.
 *
 * Caches over a body key on `(nodeId, revision)` rather than on the fragment's
 * identity: identity says nothing about an edit made in place, and will not
 * survive the body moving to its own document.
 *
 * Tracking starts at the first query, so nothing is paid for a body nobody
 * caches. A fragment not yet attached to a document cannot be observed and
 * answers a fresh revision on every call (never a stale hit).
 */
export function textBodyRevision(fragment: Y.XmlFragment): number {
  const known = revisions.get(fragment);
  if (known !== undefined) {
    // A raw Yjs writer can read twice inside its transaction, between edits:
    // deep observers have not published those edits yet.
    const doc = fragment.doc;
    return doc && hasUnpublishedTransactions(doc)
      ? unpublishedRevision(fragment, doc, known)
      : known;
  }
  const revision = ++lastRevision;
  const doc = fragment.doc;
  if (doc === null) return revision;
  trackerOf(doc);
  revisions.set(fragment, revision);
  fragment.observeDeep((_events, tx) => {
    transactionBodies(tx).set(fragment, 'published');
    advanceTextBodyRevision(fragment);
  });
  return revision;
}
