import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CompactDocumentState,
  encodeSnapshot,
  type ClientBatch,
  type BroadcastBatch,
} from '@repo/document-ops';
import { CompactDocument } from '@repo/engine/compact';
import {
  COMPACT_IDLE_MS,
  COMPACT_LOG_ENTRIES,
  CompactPersistence,
} from '../../src/persistence/CompactPersistence';

const copies: CompactPersistence[] = [];
afterEach(async () => {
  await Promise.all(copies.splice(0).map((copy) => copy.destroy()));
  vi.useRealTimers();
});

async function open(name: string) {
  const result = await CompactPersistence.open(name);
  copies.push(result.persistence);
  return result;
}

function page(id: string, seq: number): BroadcastBatch {
  return {
    opId: id,
    seq,
    actorId: 'remote',
    ops: [
      {
        op: 'create',
        kind: 'page',
        id,
        props: {
          'sys:name': id,
          'sys:placement': { parentId: null, index: 'a0' },
        },
      },
    ],
  };
}

function restore(
  snapshot: Uint8Array | null,
  log: readonly { seq: number; batch: ClientBatch }[],
) {
  const doc = CompactDocument.fromSnapshot(
    snapshot ?? encodeSnapshot(new CompactDocumentState()),
  );
  doc.replayCommitted(log);
  return doc;
}

async function seed(name: string, headSeq = 0) {
  const { persistence, stored } = await open(name);
  const state = new CompactDocumentState();
  state.headSeq = headSeq;
  const doc = CompactDocument.fromSnapshot(encodeSnapshot(state));
  await persistence.publishReplacement(stored, {
    snapshot: encodeSnapshot(doc.committed),
    headSeq,
    revision: doc.committedRevision,
    pending: [],
  });
  persistence.attach(doc);
  return { persistence, doc };
}

async function reopen(name: string, copy: CompactPersistence) {
  await copy.destroy();
  const result = await open(name);
  return { ...result, doc: restore(result.stored.snapshot, result.stored.log) };
}

describe('CompactPersistence snapshot coverage', () => {
  it('keeps a late earlier row through idle compaction and reopen after an out-of-order local ACK', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const name = `compact-gap-${crypto.randomUUID()}`;
    const { persistence, doc } = await seed(name);
    doc.transact('test', () =>
      doc.create('page', 'later', {
        'sys:name': 'later',
        'sys:placement': { parentId: null, index: 'a1' },
      }),
    );
    doc.acknowledge(doc.pendingBatches[0]!.opId, 2);
    await persistence.flush();
    await vi.advanceTimersByTimeAsync(COMPACT_IDLE_MS);
    await persistence.flush();

    doc.applyRemote(page('earlier', 1));
    persistence.writeCursor({ generation: 1, serverSeq: 2 });
    await persistence.flush();
    expect(doc.exists('page', 'earlier')).toBe(true);

    const next = await reopen(name, persistence);
    expect(next.doc.exists('page', 'earlier')).toBe(true);
    expect(next.doc.exists('page', 'later')).toBe(true);
    expect(next.stored.pending).toEqual([]);
    expect(next.stored.cursor).toEqual({ generation: 1, serverSeq: 2 });
    // Once the hole is filled, a normal compaction can retire the complete log.
    next.persistence.attach(next.doc);
    await next.persistence.compact();
    const compacted = await reopen(name, next.persistence);
    expect(compacted.stored.log).toEqual([]);
    expect(compacted.doc.exists('page', 'earlier')).toBe(true);
    expect(compacted.doc.exists('page', 'later')).toBe(true);
  });

  it('retains coverage holes across reopen before the earlier row arrives', async () => {
    const name = `compact-gap-reopen-${crypto.randomUUID()}`;
    const { persistence, doc } = await seed(name);
    doc.applyRemote(page('later', 2));
    await persistence.flush();
    const next = await reopen(name, persistence);
    next.persistence.attach(next.doc);
    await next.persistence.compact();
    next.doc.applyRemote(page('earlier', 1));
    await next.persistence.flush();
    const final = await reopen(name, next.persistence);
    expect(final.doc.exists('page', 'earlier')).toBe(true);
    expect(final.doc.exists('page', 'later')).toBe(true);
  });

  it('keeps the log intact at the size threshold until its missing prefix arrives', async () => {
    const name = `compact-threshold-${crypto.randomUUID()}`;
    const { persistence, doc } = await seed(name);
    for (let seq = 2; seq <= COMPACT_LOG_ENTRIES + 1; seq += 1)
      doc.applyRemote(page(`page-${seq}`, seq));
    await persistence.flush();
    const next = await reopen(name, persistence);
    expect(next.stored.log).toHaveLength(COMPACT_LOG_ENTRIES);
    next.persistence.attach(next.doc);
    next.doc.applyRemote(page('page-1', 1));
    await next.persistence.flush();
    const final = await reopen(name, next.persistence);
    expect(final.stored.log).toEqual([]);
    for (let seq = 1; seq <= COMPACT_LOG_ENTRIES + 1; seq += 1)
      expect(final.doc.exists('page', `page-${seq}`)).toBe(true);
  });

  it('compacts a contiguous log continuing a nonzero server snapshot', async () => {
    const name = `compact-prefix-${crypto.randomUUID()}`;
    const { persistence, doc } = await seed(name, 17);
    doc.applyRemote(page('next', 18));
    doc.applyRemote(page('last', 19));
    await persistence.compact();
    const next = await reopen(name, persistence);
    expect(next.stored.log).toEqual([]);
    expect(next.doc.committed.headSeq).toBe(19);
    expect(next.doc.exists('page', 'next')).toBe(true);
    expect(next.doc.exists('page', 'last')).toBe(true);
  });
});
