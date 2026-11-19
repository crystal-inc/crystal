import * as Y from 'yjs';
import { sha256, type CacheScope } from '@repo/shared';

const digest = (snapshot: Y.Snapshot) => sha256(Y.encodeSnapshot(snapshot));

/**
 * The exact Yjs snapshot identity. Once read, retain one snapshot's deletion
 * ranges and state vector for the lifetime of this workspace. A transaction
 * supplies new deletions and the clocks it integrated. Reads while writes
 * are still open use Yjs's authoritative snapshot of that intermediate state.
 */
export function createYjsRevision(doc: Y.Doc, scope: CacheScope) {
  const current = scope.slot<{ snapshot: Y.Snapshot; hash?: string } | null>(
    null,
  );
  let pending = 0;
  let opening = false;
  const beginBatch = () => {
    opening = true;
  };
  const begin = () => {
    opening = false;
    pending++;
  };
  const publish = (tx: Y.Transaction) => {
    pending--;
    if (pending !== 0) {
      // Queued observer writes can already be integrated before their individual
      // clocks are published. Re-establish one authoritative snapshot at rest.
      current.current = null;
      return;
    }
    const previous = current.current;
    if (!previous) return;
    const deleted = Y.createDeleteSet();
    // mergeDeleteSets can extend its input's ranges. Never mutate a deletion
    // owned by the transaction and still visible to history or sync listeners.
    for (const [client, ranges] of tx.deleteSet.clients)
      deleted.clients.set(
        client,
        ranges.map(({ clock, len }) => ({ clock, len })),
      );
    let advanced = false;
    for (const [client, end] of tx.afterState) {
      const start = tx.beforeState.get(client) ?? 0;
      if (start === end) continue;
      advanced = true;
      // A peer can send an already garbage-collected struct. It is born
      // deleted and need not occur in the transaction's delete set.
      const structs = doc.store.clients.get(client)!;
      let ranges = deleted.clients.get(client);
      for (let i = Y.findIndexSS(structs, start); i < structs.length; i++) {
        const item = structs[i]!;
        if (item.id.clock >= end) break;
        if (!item.deleted) continue;
        ranges ??= [];
        const clock = Math.max(start, item.id.clock);
        ranges.push({
          clock,
          len: Math.min(end, item.id.clock + item.length) - clock,
        });
      }
      if (ranges) deleted.clients.set(client, ranges);
    }
    if (!advanced && deleted.clients.size === 0) return;
    const ds = deleted.clients.size
      ? Y.mergeDeleteSets([previous.snapshot.ds, deleted])
      : previous.snapshot.ds;
    current.current = { snapshot: Y.createSnapshot(ds, tx.afterState) };
  };
  doc.on('beforeAllTransactions', beginBatch);
  doc.on('beforeTransaction', begin);
  doc.on('beforeObserverCalls', publish);
  return {
    read(): string {
      if (opening || pending || scope.disposed) return digest(Y.snapshot(doc));
      const value = (current.current ??= { snapshot: Y.snapshot(doc) });
      return (value.hash ??= digest(value.snapshot));
    },
    dispose() {
      doc.off('beforeAllTransactions', beginBatch);
      doc.off('beforeTransaction', begin);
      doc.off('beforeObserverCalls', publish);
      current.current = null;
    },
  };
}
