import { onHistoryCollected } from '@repo/engine/history';
import { createCacheScope } from '@repo/shared';
import * as Y from 'yjs';

// V1 writes each struct independently. Block boundaries are by struct index,
// never by byte offset. Index and clock bounds together detect a merged tail.
const BLOCK = 1024;
type Range = { clock: number; len: number };
type Block = {
  start: number;
  end: number;
  count: number;
  bytes: Uint8Array;
  deleted: Range[];
};

function append(ranges: Range[], clock: number, len: number) {
  const prior = ranges.at(-1);
  if (prior && prior.clock + prior.len === clock) prior.len += len;
  else ranges.push({ clock, len });
}

function encodeBlock(
  items: (Y.Item | Y.GC)[],
  first: number,
  limit: number,
): Block {
  const encoder = new Y.UpdateEncoderV1();
  const deleted: Range[] = [];
  for (let i = first; i < limit; i++) {
    const item = items[i]!;
    item.write(encoder, 0);
    // Incoming GC structs can be born deleted without a transaction deletion.
    if (item.deleted) append(deleted, item.id.clock, item.length);
  }
  const last = items[limit - 1]!;
  return {
    start: items[first]!.id.clock,
    end: last.id.clock + last.length,
    count: limit - first,
    bytes: encoder.toUint8Array(),
    deleted,
  };
}

/**
 * Internal writer capability. The caller treats all returned bytes as immutable.
 * One cached V1 encoding per active writer, invalidated at transaction cleanup,
 * cleared on the last view and disposed with the owning document.
 *
 * In Yjs 13.6, splitItem records every split in _mergeStructs. Discard that
 * client's blocks even if cleanup rejoined the split at the same clock. Without
 * a split the only changes to existing ranges are deletion, GC and merging.
 * A merge shrinks the struct count or moves a block boundary. GC of a removed
 * parent can replace already deleted children from *other* clients, even if the
 * children are absent from this delete set. Recheck those blocks too.
 * The undo history collects what it lets go of outside any transaction. That
 * changes deleted structs alone, so it drops the same blocks.
 */
export function createYjsSnapshotParts(doc: Y.Doc) {
  const scope = createCacheScope();
  const clients = scope.map<number, (Block | undefined)[]>();
  let active = false;
  function begin() {
    // An interrupted earlier cleanup cannot certify a cached image.
    if (active) scope.clear();
    active = true;
  }
  function finish(_doc: Y.Doc, transactions: Y.Transaction[]) {
    for (const tx of transactions) {
      for (const item of tx._mergeStructs) clients.delete(item.id.client);
      if (!tx.deleteSet.clients.size) continue;
      for (const [client, blocks] of clients) {
        const ranges = tx.deleteSet.clients.get(client) ?? [];
        let j = 0;
        for (let i = 0; i < blocks.length; i++) {
          const block = blocks[i];
          if (!block) continue;
          while (
            j < ranges.length &&
            ranges[j]!.clock + ranges[j]!.len <= block.start
          )
            j++;
          if (
            block.deleted.length ||
            (j < ranges.length && ranges[j]!.clock < block.end)
          )
            blocks[i] = undefined;
        }
      }
    }
    active = false;
  }
  function dropDeleted() {
    for (const blocks of clients.values())
      for (let i = 0; i < blocks.length; i++)
        if (blocks[i]?.deleted.length) blocks[i] = undefined;
  }
  function dispose() {
    doc.off('beforeAllTransactions', begin);
    doc.off('afterAllTransactions', finish);
    doc.off('destroy', dispose);
    stopCollected();
    scope.dispose();
  }
  doc.on('beforeAllTransactions', begin);
  doc.on('afterAllTransactions', finish);
  doc.on('destroy', dispose);
  const stopCollected = onHistoryCollected(doc, dropDeleted);
  return {
    clear: scope.clear,
    dispose,
    capture() {
      const store = doc.store;
      if (
        active ||
        scope.disposed ||
        doc.isDestroyed ||
        doc._transactionCleanups.length ||
        store.pendingDs ||
        store.pendingStructs
      )
        return;
      const parts: Uint8Array[] = [];
      const deleted = Y.createDeleteSet();
      const count = new Y.UpdateEncoderV1();
      count.writeLen(store.clients.size);
      parts.push(count.toUint8Array());
      for (const [client, items] of [...store.clients].sort(
        (a, b) => b[0] - a[0],
      )) {
        if (!items.length || items[0]!.id.clock !== 0) return;
        const header = new Y.UpdateEncoderV1();
        header.writeLen(items.length);
        header.writeClient(client);
        header.writeLen(0);
        parts.push(header.toUint8Array());
        let blocks = clients.get(client);
        if (!blocks) clients.set(client, (blocks = []));
        const ranges: Range[] = [];
        for (
          let first = 0, index = 0;
          first < items.length;
          first += BLOCK, index++
        ) {
          const limit = Math.min(items.length, first + BLOCK);
          const last = items[limit - 1]!;
          let block = blocks[index];
          if (
            !block ||
            block.count !== limit - first ||
            block.start !== items[first]!.id.clock ||
            block.end !== last.id.clock + last.length
          ) {
            blocks[index] = block = encodeBlock(items, first, limit);
          }
          parts.push(block.bytes);
          for (const range of block.deleted)
            append(ranges, range.clock, range.len);
        }
        blocks.length = Math.ceil(items.length / BLOCK);
        if (ranges.length) deleted.clients.set(client, ranges);
      }
      // encodeSnapshot writes exactly the V1 delete set followed by the
      // state vector. An empty vector occupies one trailing zero byte.
      const deleteSet = Y.encodeSnapshot(
        Y.createSnapshot(deleted, new Map()),
      ).subarray(0, -1);
      parts.push(deleteSet);
      return { parts, deleteSet, vector: Y.encodeStateVector(doc) };
    },
  };
}
