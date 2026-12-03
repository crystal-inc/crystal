/**
 * Text bodies for the `Y.UndoManager` oracle (`_yjsUndoOracle.ts`).
 *
 * A text body is a document of its own; the node map carries its update log
 * (`@repo/engine/scene` `textBodyStore.ts`). Deleting a log entry does not
 * take an edit back out of a body, so `Y.UndoManager` alone would leave text
 * untouched. The oracle therefore keeps every log entry (`deleteFilter`) and,
 * for each entry the item being undone appended, reverts that body change on
 * the body itself, inside the same undo transaction, so the revert lands on
 * the opposite stack. An item that changed nothing but text would look empty
 * to `Y.UndoManager`, which would then pop the NEXT item too; such an item is
 * popped here instead.
 */
import * as Y from 'yjs';
import {
  isTextBodyCarrier,
  isTextBodyEntry,
  textBodyChangeOfUpdate,
  textBodyStoreFor,
} from '@repo/engine/scene';

type NativeItem = Y.UndoManager['redoStack'][number];
type DeleteSet = NativeItem['insertions'];

interface Internals {
  currStackItem: NativeItem | null;
  undoing: boolean;
  redoing: boolean;
}

/**
 * Bodies whose edit could not be reverted: the carrier was removed and then
 * restored as a new incarnation (a Yjs redo), which the log entry being
 * undone does not belong to. The history manager reverts the live body.
 */
const lostReverts = new WeakMap<Y.UndoManager, () => void>();

/** Whether `item`'s redo chain ends at a live incarnation. */
function liveIncarnation(doc: Y.Doc, item: Y.Item): boolean {
  let current: Y.Item | null = item;
  const seen = new Set<Y.Item>();
  while (current !== null && current.redone !== null && !seen.has(current)) {
    seen.add(current);
    current = Y.getItem(doc.store, current.redone) as Y.Item | null;
  }
  return current !== item && current !== null && !current.deleted;
}

function revertEntry(manager: Y.UndoManager, item: Y.Item): void {
  const carrier = item.parent;
  if (!isTextBodyCarrier(carrier)) return;
  if (carrier._item?.deleted) {
    if (liveIncarnation(manager.doc, carrier._item)) lostReverts.get(manager)?.();
    return;
  }
  const store = textBodyStoreFor(manager.doc);
  const entries = item.content.getContent() as Uint8Array[];
  for (let index = entries.length - 1; index >= 0; index -= 1)
    store.revert(carrier, textBodyChangeOfUpdate(entries[index]!));
}

/**
 * Install the body-reverting delete filter on `manager`. `onLostRevert` runs
 * when an undone body edit belongs to a removed incarnation of its body.
 */
export function installTextBodyUndo(
  manager: Y.UndoManager,
  onLostRevert: () => void,
): void {
  lostReverts.set(manager, onLostRevert);
  manager.deleteFilter = (item) => {
    if (!isTextBodyEntry(item)) return true;
    revertEntry(manager, item);
    return false;
  };
}

function forEachItem(doc: Y.Doc, ds: DeleteSet, visit: (item: Y.Item) => void) {
  ds.clients.forEach((ranges, client) => {
    const structs = doc.store.clients.get(client);
    if (!structs || structs.length === 0) return;
    for (const { clock, len } of ranges as { clock: number; len: number }[]) {
      let index = Y.findIndexSS(structs as never, Math.min(clock, structs.at(-1)!.id.clock));
      for (; index < structs.length; index += 1) {
        const struct = structs[index]!;
        if (struct.id.clock >= clock + len) break;
        if (struct.id.clock + struct.length > clock && struct instanceof Y.Item)
          visit(struct);
      }
    }
  });
}

function textEntries(manager: Y.UndoManager, item: NativeItem) {
  const inScope = (struct: Y.Item) =>
    manager.scope.some((type) => Y.isParentOf(type as never, struct));
  const entries: Y.Item[] = [];
  let other = false;
  forEachItem(manager.doc, item.insertions, (struct) => {
    if (!inScope(struct)) return;
    if (isTextBodyEntry(struct)) entries.push(struct);
    else if (!struct.deleted || struct.redone !== null) other = true;
  });
  forEachItem(manager.doc, item.deletions, (struct) => {
    if (inScope(struct) && struct.deleted && !isTextBodyEntry(struct)) other = true;
  });
  return { entries, other };
}

/**
 * Pop the top item of `kind` when it changed nothing but text; true when it
 * did (and was popped here).
 */
export function popTextOnlyItem(
  manager: Y.UndoManager,
  kind: 'undo' | 'redo',
): boolean {
  const stack = kind === 'undo' ? manager.undoStack : manager.redoStack;
  const top = stack.at(-1);
  if (!top) return false;
  const { entries, other } = textEntries(manager, top);
  if (entries.length === 0 || other) return false;
  const internals = manager as unknown as Internals;
  stack.pop();
  internals.currStackItem = top;
  if (kind === 'undo') internals.undoing = true;
  else internals.redoing = true;
  try {
    manager.doc.transact(() => {
      for (let index = entries.length - 1; index >= 0; index -= 1)
        revertEntry(manager, entries[index]!);
    }, manager);
  } finally {
    internals.undoing = false;
    internals.redoing = false;
  }
  try {
    (manager as unknown as { emit(n: string, a: unknown[]): void }).emit(
      'stack-item-popped',
      [
        { stackItem: top, type: kind, origin: manager, changedParentTypes: new Map() },
        manager,
      ],
    );
  } finally {
    internals.currStackItem = null;
  }
  return true;
}
