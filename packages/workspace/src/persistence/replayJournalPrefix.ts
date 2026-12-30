import * as Y from 'yjs';
import type { WorkspaceJournal, WorkspaceJournalSize } from './types';

type Prefix = Awaited<ReturnType<WorkspaceJournal['load']>>;

export interface ReplayedJournalPrefix {
  readonly size: WorkspaceJournalSize;
  /** The prefix as one update, or null if the document holds anything less or more. */
  isExact(): boolean;
  encode(): Uint8Array | null;
  release(): void;
}

const isIncomplete = (doc: Y.Doc) =>
  doc.store.pendingStructs !== null || doc.store.pendingDs !== null;

/**
 * Yjs drops redundant formatting marks after replaying a remote update. Every
 * replay of the prefix repeats that, `compactYjsJournal` included, so it is no
 * change of the document's own.
 */
function onlyDropsFormatting(transaction: Y.Transaction): boolean {
  for (const [client, clock] of transaction.afterState)
    if (transaction.beforeState.get(client) !== clock) return false;
  let only = true;
  Y.iterateDeletedStructs(transaction, transaction.deleteSet, (struct) => {
    only &&=
      struct instanceof Y.Item && struct.content instanceof Y.ContentFormat;
  });
  return only;
}

/**
 * Replay a loaded prefix into a document nobody edits yet, and keep watching
 * until released: `encode` answers only while the document is that exact prefix.
 */
export function replayJournalPrefix(
  doc: Y.Doc,
  prefix: Prefix,
  origin: object,
): ReplayedJournalPrefix {
  const { checkpoint, updates } = prefix;
  let exact = doc.store.clients.size === 0 && !isIncomplete(doc);
  const watch = (transaction: Y.Transaction) => {
    if (transaction.origin !== origin && !onlyDropsFormatting(transaction))
      exact = false;
  };
  const release = () => doc.off('afterTransaction', watch);
  doc.on('afterTransaction', watch);
  try {
    if (checkpoint) Y.applyUpdate(doc, checkpoint, origin);
    for (const update of updates) Y.applyUpdate(doc, update, origin);
  } catch (error) {
    release();
    throw error;
  }
  let updateBytes = 0;
  let largestUpdateBytes = 0;
  for (const { byteLength } of updates) {
    updateBytes += byteLength;
    largestUpdateBytes = Math.max(largestUpdateBytes, byteLength);
  }
  const isExact = () => exact && !isIncomplete(doc);
  return {
    isExact,
    size: {
      checkpointBytes: checkpoint?.byteLength ?? 0,
      updateCount: updates.length,
      updateBytes,
      largestUpdateBytes,
    },
    encode: () => (isExact() ? Y.encodeStateAsUpdate(doc) : null),
    release,
  };
}
