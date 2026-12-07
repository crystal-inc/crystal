/**
 * Text bodies for the `Y.UndoManager` oracle (`_yjsUndoOracle.ts`).
 *
 * A text body is a document of its own; the node map carries its update log
 * (`@repo/engine/scene` `textBodyStore.ts`). Undo appends a compensating
 * update to the body inside the native undo transaction. The oracle reports
 * that actual change to `Y.UndoManager` while preserving the original log.
 */
import * as Y from 'yjs';
import {
  isTextBodyCarrier,
  isTextBodyEntry,
  textBodyChangeOfUpdate,
  textBodyStoreFor,
} from '@repo/engine/scene';

/** Revert one append-only log item and report whether it changed the body. */
function revertEntry(manager: Y.UndoManager, item: Y.Item): boolean {
  const carrier = item.parent;
  if (!isTextBodyCarrier(carrier) || carrier._item?.deleted) return false;
  const store = textBodyStoreFor(manager.doc);
  const entries = item.content.getContent() as Uint8Array[];
  let changed = false;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    if (store.revert(carrier, textBodyChangeOfUpdate(entries[index]!)))
      changed = true;
  }
  return changed;
}

/** Install the body-reverting delete filter on `manager`. */
export function installTextBodyUndo(manager: Y.UndoManager): void {
  manager.deleteFilter = (item) => {
    if (!isTextBodyEntry(item)) return true;
    if (!revertEntry(manager, item)) return false;

    // Yjs 13.6.30 calls item.delete() synchronously after a true filter
    // result and counts that item as changed. The compensation already did
    // the work. Preserve its source log bytes for peers and let the native
    // manager report the actual popped item in its stack events.
    if (Object.hasOwn(item, 'delete'))
      throw new Error('Expected the native Yjs Item.delete method');
    Object.defineProperty(item, 'delete', {
      configurable: true,
      value: () => {
        Reflect.deleteProperty(item, 'delete');
      },
    });
    return true;
  };
}
