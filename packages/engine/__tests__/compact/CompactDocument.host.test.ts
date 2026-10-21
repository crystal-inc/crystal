import { describe, expect, it } from 'vitest';
import { applyOps, CompactDocumentState, type ClientBatch, type DocumentOp } from '@repo/document-ops';
import { CompactDocument, type CompactLedgerEvent } from '../../src/compact';

const PAGE = { 'sys:name': 'Page', 'sys:placement': { parentId: null, index: 'a0' } };

function seeded(): CompactDocumentState {
  const state = new CompactDocumentState();
  const ops: DocumentOp[] = [{ op: 'create', kind: 'page', id: 'p', props: PAGE }];
  if (applyOps(state, { opId: 'seed', baseSeq: 0, ops }, 1).status !== 'accepted') throw new Error('seed');
  return state;
}

function client() {
  const sent: ClientBatch[] = [];
  const doc = new CompactDocument(seeded(), { clientID: 7, outbox: { send: (batch) => sent.push(batch) } });
  return { doc, sent };
}

const rename = (doc: CompactDocument, name: string) => doc.transact('o', () => doc.set('page', 'p', 'sys:name', name));

describe('CompactDocument — host integration', () => {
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
    doc.applyRemote({ seq: 3, opId: 'r', actorId: 'x', ops: [{ op: 'set', kind: 'page', id: 'p', key: 'sys:name', value: 'R' }] });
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
    expect(sent[0]!.ops.map((op) => (op.op === 'set' && 'value' in op ? op.value : null))).toEqual(['A', 'B']);
    expect(doc.pendingBatches).toEqual(sent);
    expect(doc.get('page', 'p', 'sys:name')).toBe('B');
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
    const copy = new CompactDocument(seeded(), { clientID: 7, outbox: { send: (batch) => resent.push(batch) } });
    copy.replayCommitted(log);
    copy.restorePending(pending, { send: true });
    expect(copy.committed.get('page', 'p', 'sys:name')).toBe('A');
    expect(copy.get('page', 'p', 'sys:name')).toBe('B');
    expect(resent).toEqual(pending);
    expect(copy.revision).toBe(doc.revision);
  });
});
