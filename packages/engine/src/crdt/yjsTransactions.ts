import type * as Y from 'yjs';

/**
 * The Yjs transaction boundary.
 *
 * Yjs keeps its transaction bookkeeping on private fields (`_transaction`,
 * `_transactionCleanups`, `_needFormattingCleanup`). This module is the ONE
 * place in the engine that touches them; everything above it asks the questions below instead. The
 * scene graph's read-your-own-writes path no longer needs Yjs's per-type
 * change sets at all (it answers from its own `SceneTransaction` overlay)
 * and only uses this module to learn WHETHER a transaction is open, whether
 * it is the sole unpublished one, and whether the engine opened it.
 *
 * Under the compact property store these questions are answered by that
 * store's own transaction lifecycle and this module goes away.
 */

/** The transaction whose body is currently executing, or `null`. Observer
 * callbacks run with no open transaction; a write made from one opens a new,
 * queued transaction. */
export function activeTransaction(ydoc: Y.Doc): Y.Transaction | null {
  return ydoc._transaction;
}

/** A body edit is observable in the CRDT before its deep observers publish a revision. */
export function hasUnpublishedTransactions(ydoc: Y.Doc): boolean {
  return ydoc._transactionCleanups.length > 0;
}

/** True when `transaction` is the only transaction awaiting observer
 * publication. A transaction opened from an observer is queued behind the one
 * being published, whose changes may not have reached any read mirror yet. */
export function isSoleUnpublishedTransaction(
  ydoc: Y.Doc,
  transaction: Y.Transaction,
): boolean {
  const cleanups = ydoc._transactionCleanups;
  return cleanups.length === 1 && cleanups[0] === transaction;
}

/**
 * Keep every text format peers write to `ydoc`, also where two say the same.
 *
 * After a change it receives, Yjs deletes the first of two equal formats, which
 * may be the one a peer means to keep once the other is undone. Released
 * clients delete the second as they read a change, so beside one of them both
 * would go. Two equal formats read as one, so keeping them shows nothing.
 */
export function keepRepeatedFormats(ydoc: Y.Doc): void {
  ydoc.on('afterTransaction', skipFormattingCleanup);
}

/** Yjs asks for the cleanup in observers and runs it after this event. */
function skipFormattingCleanup(transaction: Y.Transaction): void {
  transaction._needFormattingCleanup = false;
}

/** Weak transaction provenance only: no document data is retained here. */
const engineTransactions = new WeakSet<Y.Transaction>();

/** Mark a transaction as opened by the engine's own `transact` helper. */
export function registerEngineTransaction(transaction: Y.Transaction): void {
  engineTransactions.add(transaction);
}

/**
 * Was this transaction opened by the engine's `transact` helper? Every
 * scene write made through the engine API inside such a transaction is
 * recorded by the writer's overlay. A transaction Yjs or a library opened
 * itself (Undo/Redo, an applied update, a ProseMirror binding) writes the
 * document directly, so its readers must not trust an overlay.
 */
export function isEngineTransaction(transaction: Y.Transaction): boolean {
  return engineTransactions.has(transaction);
}
