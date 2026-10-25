import * as Y from 'yjs';
/** Reconstruct only the persisted prefix, away from the live editor document. */
export function compactYjsJournal(
  checkpoint: Uint8Array | null,
  updates: readonly Uint8Array[],
): Uint8Array {
  const doc = new Y.Doc();
  try {
    if (checkpoint) Y.applyUpdate(doc, checkpoint);
    for (const update of updates) Y.applyUpdate(doc, update);
    if (doc.store.pendingStructs !== null || doc.store.pendingDs !== null)
      throw new Error('Incomplete Yjs journal prefix');
    return Y.encodeStateAsUpdate(doc);
  } finally {
    doc.destroy();
  }
}
