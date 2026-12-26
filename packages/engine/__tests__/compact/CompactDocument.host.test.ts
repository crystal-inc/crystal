import { describe, expect, it } from 'vitest';
import {
  applyOps,
  CompactDocumentState,
  type ClientBatch,
  type DocumentOp,
} from '@repo/document-ops';
import { CompactDocument, type CompactLedgerEvent } from '../../src/compact';

const PAGE = {
  'sys:name': 'Page',
  'sys:placement': { parentId: null, index: 'a0' },
};

function seeded(): CompactDocumentState {
  const state = new CompactDocumentState();
  const ops: DocumentOp[] = [
    { op: 'create', kind: 'page', id: 'p', props: PAGE },
  ];
  if (
    applyOps(state, { opId: 'seed', baseSeq: 0, ops }, 1).status !== 'accepted'
  )
    throw new Error('seed');
  return state;
}

function client() {
  const sent: ClientBatch[] = [];
  const doc = new CompactDocument(seeded(), {
    clientID: 7,
    outbox: { send: (batch) => sent.push(batch) },
  });
  return { doc, sent };
}

const rename = (doc: CompactDocument, name: string) =>
  doc.transact('o', () => doc.set('page', 'p', 'sys:name', name));

describe('CompactDocument: host integration', () => {
  it('marks each fresh incarnation once and keeps ordinary and legacy restores compatible', () => {
    const { doc, sent } = client();
    const remove: DocumentOp = { op: 'tombstone', kind: 'page', id: 'p' };
    const fresh: DocumentOp = {
      op: 'set',
      kind: 'page',
      id: 'p',
      key: 'sys:tombstone',
      value: true,
    };
    const restore: DocumentOp = {
      op: 'set',
      kind: 'page',
      id: 'p',
      key: 'sys:tombstone',
      absent: true,
    };
    doc.transact('already live', () => doc.untombstone('page', 'p', true));
    expect(sent).toHaveLength(0);
    doc.transact('delete', () => doc.tombstone('page', 'p'));
    doc.transact('recreate', () => doc.untombstone('page', 'p', true));
    doc.transact('replace', () => {
      doc.tombstone('page', 'p');
      doc.untombstone('page', 'p', true);
    });
    expect(sent.map((batch) => batch.ops)).toEqual([
      [remove],
      [fresh, restore],
      [remove, fresh, restore],
    ]);
    doc.transact('delete', () => doc.tombstone('page', 'p'));
    const release = doc.holdOutbound();
    doc.transact('undo delete', () => doc.untombstone('page', 'p'));
    doc.transact('replace after undo', () => {
      doc.tombstone('page', 'p');
      doc.untombstone('page', 'p', true);
    });
    release();
    const heldReplacement = sent.at(-1)!.ops;
    expect(heldReplacement).toEqual([restore, remove, fresh, restore]);

    const { doc: receiver } = client();
    const original = receiver.incarnationOf('page', 'p');
    let seq = 1;
    const deliver = (ops: readonly DocumentOp[]) =>
      receiver.applyRemote({
        seq: ++seq,
        opId: String(seq),
        actorId: 'peer',
        ops,
      });
    deliver([remove]);
    deliver([restore]);
    expect(receiver.incarnationOf('page', 'p')).toBe(original);
    deliver([remove]);
    deliver([restore, remove, restore]);
    expect(receiver.incarnationOf('page', 'p')).toBe(original);
    deliver([remove]);
    deliver([fresh, restore]);
    expect(receiver.isLive('page', 'p')).toBe(true);
    expect(receiver.incarnationOf('page', 'p')).not.toBe(original);
    const replacement = receiver.incarnationOf('page', 'p');
    receiver.applyRemote({
      seq,
      opId: String(seq),
      actorId: 'peer',
      ops: [fresh, restore],
    });
    expect(receiver.incarnationOf('page', 'p')).toBe(replacement);
    deliver([remove]);
    deliver(heldReplacement);
    expect(receiver.incarnationOf('page', 'p')).not.toBe(replacement);
    doc.destroy();
    receiver.destroy();
  });

  it('remembers a fresh incarnation that finishes deleted only when its tombstone cell wins', () => {
    const { doc } = client();
    const remove: DocumentOp = { op: 'tombstone', kind: 'page', id: 'p' };
    const restore: DocumentOp = {
      op: 'set',
      kind: 'page',
      id: 'p',
      key: 'sys:tombstone',
      absent: true,
    };
    const fresh: DocumentOp = {
      op: 'set',
      kind: 'page',
      id: 'p',
      key: 'sys:tombstone',
      value: true,
    };
    const deliver = (seq: number, ops: DocumentOp[]) =>
      doc.applyRemote({ seq, opId: String(seq), actorId: 'peer', ops });
    const incarnation = () => doc.incarnationOf('page', 'p');
    const original = incarnation();
    deliver(2, [fresh]);
    expect(incarnation()).toBe(original);
    deliver(3, [restore]);
    deliver(4, [remove, restore, remove]);
    expect(incarnation()).toBe(original);
    deliver(5, [fresh, restore, remove]);
    const replacement = incarnation();
    expect(replacement).not.toBe(original);
    expect(doc.isLive('page', 'p')).toBe(false);
    deliver(5, [fresh, restore, remove]);
    deliver(4, [fresh, restore]);
    expect(incarnation()).toBe(replacement);
    expect(doc.isLive('page', 'p')).toBe(false);
    deliver(6, [restore]);
    expect(incarnation()).toBe(replacement);
    expect(doc.isLive('page', 'p')).toBe(true);
    doc.destroy();
  });

  it('runs the local write guard before a local transaction, never for server answers', () => {
    const { doc, sent } = client();
    let allowed = false;
    doc.setLocalWriteGuard(() => {
      if (!allowed) throw new Error('denied');
    });
    expect(() => rename(doc, 'A')).toThrow('denied');
    expect(sent).toHaveLength(0);
    allowed = true;
    rename(doc, 'A');
    allowed = false;
    expect(doc.acknowledge(sent[0]!.opId, 2)).toBe(true);
    doc.applyRemote({
      seq: 3,
      opId: 'r',
      actorId: 'x',
      ops: [{ op: 'set', kind: 'page', id: 'p', key: 'sys:name', value: 'R' }],
    });
    expect(doc.get('page', 'p', 'sys:name')).toBe('R');
  });

  it('holds batches and sends them coalesced, in order, on release', () => {
    const { doc, sent } = client();
    const release = doc.holdOutbound();
    rename(doc, 'A');
    rename(doc, 'B');
    expect(sent).toHaveLength(0);
    expect(doc.pendingBatches).toHaveLength(2);
    release();
    release();
    expect(sent).toHaveLength(1);
    expect(
      sent[0]!.ops.map((op) =>
        op.op === 'set' && 'value' in op ? op.value : null,
      ),
    ).toEqual(['A', 'B']);
    expect(doc.pendingBatches).toEqual(sent);
    expect(doc.get('page', 'p', 'sys:name')).toBe('B');
  });

  it('does not persist or replay an unfinished action when a prior acknowledgement arrives', () => {
    const { doc, sent } = client();
    const writes: string[][] = [];
    doc.subscribeLedger((event) => {
      if (event.kind === 'pending')
        writes.push(event.batches.map((batch) => batch.opId));
    });
    rename(doc, 'Earlier');
    const before = sent[0]!;
    const release = doc.holdOutbound((origin) =>
      origin === 'o' ? 'action' : 'independent',
    );
    rename(doc, 'Cancel me');
    expect(doc.get('page', 'p', 'sys:name')).toBe('Cancel me');
    expect(doc.pendingBatches).toEqual([before]);
    doc.acknowledge(before.opId, 2);
    doc.resendPending();
    expect(sent).toEqual([before]);
    expect(doc.pendingBatches).toEqual([]);
    expect(writes).toEqual([[before.opId], []]);
    release('rollback');
    expect(doc.get('page', 'p', 'sys:name')).toBe('Earlier');
    expect(doc.effectiveBatches).toEqual([]);
    expect(sent).toEqual([before]);
    doc.destroy();
  });

  it('reports the pending list and every sequenced batch to the ledger', () => {
    const { doc, sent } = client();
    const events: CompactLedgerEvent['kind'][] = [];
    doc.subscribeLedger((event) => events.push(event.kind));
    rename(doc, 'A');
    doc.acknowledge(sent[0]!.opId, 2);
    doc.applyRemote({ seq: 3, opId: 'r', actorId: 'x', ops: [] });
    expect(events).toEqual(['pending', 'committed', 'pending', 'committed']);
  });

  it('keeps the revision across an acknowledgement and moves it for remote batches', () => {
    const { doc, sent } = client();
    const start = doc.revision;
    rename(doc, 'A');
    const pending = doc.revision;
    expect(pending).not.toBe(start);
    doc.acknowledge(sent[0]!.opId, 2);
    expect(doc.revision).toBe(pending);
    doc.applyRemote({ seq: 3, opId: 'r', actorId: 'x', ops: [] });
    expect(doc.revision).not.toBe(pending);
  });

  it('rebuilds from a durable copy: committed log replayed, pending restored', () => {
    const { doc, sent } = client();
    rename(doc, 'A');
    doc.acknowledge(sent[0]!.opId, 2);
    rename(doc, 'B');
    const log = [{ seq: 2, batch: sent[0]! }];
    const pending = [...doc.pendingBatches];

    const resent: ClientBatch[] = [];
    const copy = new CompactDocument(seeded(), {
      clientID: 7,
      outbox: { send: (batch) => resent.push(batch) },
    });
    copy.replayCommitted(log);
    copy.restorePending(pending, { send: true });
    expect(copy.committed.get('page', 'p', 'sys:name')).toBe('A');
    expect(copy.get('page', 'p', 'sys:name')).toBe('B');
    expect(resent).toEqual(pending);
    expect(copy.revision).toBe(doc.revision);
  });
});
