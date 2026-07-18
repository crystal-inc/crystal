/**
 * Per-client text-editing marker helpers. Each Y.Doc client writes its current
 * editing target into its own slot of the `editingSessions` root, keyed by
 * `ydoc.clientID`. These free helpers own the slot read / write / delete; the
 * public `WorkspaceDoc` methods pick the transaction origin (tracked vs
 * ephemeral) and delegate here.
 */

import * as Y from 'yjs';
import { transact } from '@repo/engine/scene';

function slotKey(ydoc: Y.Doc): string {
  return String(ydoc.clientID);
}

/**
 * Write the local client's editing target under `origin`. Pass the WorkspaceDoc
 * instance to land the write on the UndoManager's tracked origin (undoable
 * enter / exit editing); pass an ephemeral origin for a silent, untracked
 * write. `null` clears the slot rather than deleting the key, keeping the undo
 * inverse symmetric.
 */
export function writeLocalEditingNodeId(
  ydoc: Y.Doc,
  yEditingSessions: Y.Map<string | null>,
  origin: unknown,
  nodeId: string | null,
): void {
  transact(ydoc, origin, () => {
    yEditingSessions.set(slotKey(ydoc), nodeId);
  });
}

/** Read the local client's current editing target, or `null` if unset. */
export function readLocalEditingNodeId(
  ydoc: Y.Doc,
  yEditingSessions: Y.Map<string | null>,
): string | null {
  return yEditingSessions.get(slotKey(ydoc)) ?? null;
}

/**
 * Delete the local client's slot outright. Housekeeping on teardown so the
 * persisted Y.Doc doesn't accumulate one stale `clientID → null` key per
 * session; the caller wraps this in the ephemeral (untracked) origin.
 */
export function deleteLocalEditingSlot(
  ydoc: Y.Doc,
  yEditingSessions: Y.Map<string | null>,
): void {
  yEditingSessions.delete(slotKey(ydoc));
}
