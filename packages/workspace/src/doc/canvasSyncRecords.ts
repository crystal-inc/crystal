/**
 * Canvas-sync pairing records: which page of this document is bound to a page in
 * another design tool, and what has already reached it.
 *
 * ## Why this is a root of its own, outside the Undo scope
 *
 * A pairing record is bookkeeping ABOUT the document, not content OF it, and the
 * distinction has a concrete consequence rather than being a matter of taste.
 * Undoing a design change must not also undo the record that the change had been
 * synchronized: the record would then claim a state was delivered that no longer
 * exists, and re-sending would be decided by the undo stack instead of by what
 * the two pages actually hold. Restoring an older document state must likewise
 * not silently re-pair or un-pair a page nobody asked about.
 *
 * So this follows the precedent already set by the content-addressed image and
 * font registries, and by the candidate commit ledger: a root map that is
 * deliberately absent from the `Y.UndoManager` scope in `WorkspaceDoc`, written
 * through the same tracked origin so persistence and collaboration still see an
 * ordinary local write.
 *
 * ## Why the record is opaque here
 *
 * This module stores and returns plain JSON values and validates nothing about
 * their shape. The schema belongs to `@repo/canvas-sync`, which owns the
 * protocol, the reconciler and the parsing discipline for untrusted input — and a
 * persisted document IS untrusted input, since it can arrive from persistence or
 * from a collaborator. A second definition of the record here would be a copy
 * free to drift from the one that matters.
 */

import type * as Y from 'yjs';
import { transact } from '@repo/engine/scene';
import type { WorkspaceDoc } from './WorkspaceDoc';
import { CANVAS_SYNC } from './workspaceRoots';

/**
 * The pairing records of one workspace document.
 *
 * Keys are chosen by the caller and name one pairing — canvas sync uses the
 * document page together with the target it is synchronized with, so a page can
 * hold one pairing per destination without any key colliding.
 */
export interface CanvasSyncRecordStore {
  /** Every record this document holds, by key. Values are JSON, never validated. */
  read(): ReadonlyMap<string, unknown>;
  /** Replace (or create) one record. */
  write(key: string, record: unknown): void;
  /** Forget one record — what unpairing does. */
  forget(key: string): void;
}

const STORES = new WeakMap<WorkspaceDoc, CanvasSyncRecordStore>();

/**
 * The canvas-sync record store for a document, created once per document.
 *
 * Deliberately a function rather than a `WorkspaceDoc` method: the record schema
 * is another package's, and the document should not grow an API shaped by one
 * feature's storage. The same reasoning, and the same `WeakMap` shape, as the
 * candidate commit ledger next door — which an architecture test pins to its own
 * consumers by NAME, so this comment says which one it means without naming it.
 */
export function canvasSyncRecordsFor(doc: WorkspaceDoc): CanvasSyncRecordStore {
  const existing = STORES.get(doc);
  if (existing !== undefined) return existing;

  const root = (): Y.Map<unknown> => doc.ydoc.getMap<unknown>(CANVAS_SYNC);
  const store: CanvasSyncRecordStore = {
    read: () => new Map(root().entries()),
    write(key, record) {
      transact(doc.ydoc, doc, () => {
        root().set(key, record);
      });
    },
    forget(key) {
      transact(doc.ydoc, doc, () => {
        root().delete(key);
      });
    },
  };
  STORES.set(doc, store);
  return store;
}
