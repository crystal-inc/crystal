import { describe, expect, it, vi } from 'vitest';
import {
  COMPACT_REALTIME_CLOSE_CODE,
  YJS_DOCUMENT_CLOSE_REASON,
  encodeCompactSnapshotEnvelope,
} from '@repo/api-contracts';
import {
  CompactDocumentState,
  applyOps,
  encodeBase64,
  encodeBatch,
  encodeSnapshot,
  type ClientBatch,
} from '@repo/document-ops';
import { CompactDocument } from '@repo/engine/compact';
import { sha256 } from '@repo/shared';
import {
  createCompactRealtimeClient,
  type CompactBatchRejection,
  type CompactRealtimeClientOptions,
  type CompactRealtimeDocument,
} from '@/features/editor/core/workspace/compactRealtimeClient';
import type { WorkspaceRealtimeSocket } from '@/features/editor/core/workspace/workspaceRealtimeClient';
import { createWorkspaceHeadController } from '@/features/editor/core/workspace/workspaceHead';

const DOC = 'document-1';
const ENDPOINT = 'wss://api.example.com/realtime/workspace';
const GENESIS = `sha256:${'0'.repeat(64)}`;
const hashOf = (bytes: Uint8Array) => `sha256:${sha256(bytes)}`;
const chain = (previous: string, updateHash: string) => `sha256:${sha256(`${previous}\0${updateHash}`)}`;

type Row = { seq: number; batch: ClientBatch; bytes: Uint8Array; stateHash: string };

/**
 * An in-memory v4 server: the real `applyOps` at its head, the op log, idempotency by opId, a
 * snapshot route and the `/updates` replay route.
 */
class FakeServer {
  readonly state = new CompactDocumentState();
  generation = 1;
  rows: Row[] = [];
  sockets = new Set<FakeSocket>();
  /** When false, head advances carry no batch (the client must replay over HTTP). */
  inlineHeads = true;
  /** When false, nothing is broadcast (a lost hint). */
  broadcastHeads = true;

  get seq() {
    return this.rows.length;
  }
  get stateHash() {
    return this.rows.at(-1)?.stateHash ?? GENESIS;
  }

  /** A write made by another party straight into the log. */
  commit(batch: ClientBatch): Row {
    const existing = this.rows.find((row) => row.batch.opId === batch.opId);
    if (existing) return existing;
    const result = applyOps(this.state, batch, this.seq + 1);
    if (result.status !== 'accepted') throw new Error(`fixture batch refused: ${result.rejection.code}`);
    const bytes = encodeBatch(batch);
    const row = { seq: this.seq + 1, batch, bytes, stateHash: chain(this.stateHash, hashOf(bytes)) };
    this.rows.push(row);
    if (this.broadcastHeads) for (const socket of this.sockets) socket.deliver(this.headFrame(row));
    return row;
  }

  headFrame(row: Row) {
    return {
      kind: 'headAdvanced',
      documentId: DOC,
      generation: this.generation,
      seq: row.seq,
      stateHash: row.stateHash,
      author: { kind: 'user' },
      ...(this.inlineHeads
        ? { batch: { seq: row.seq, opId: row.batch.opId, actorId: 'user', ops: row.batch.ops } }
        : {}),
    };
  }

  receive(socket: FakeSocket, frame: Record<string, unknown>) {
    if (frame.kind === 'hello') return this.hello(socket, frame.cursor as { generation: number; serverSeq: number } | null);
    if (frame.kind === 'batch') {
      const batch = frame.batch as ClientBatch;
      if (frame.generation !== this.generation) {
        return socket.deliver({ kind: 'batchRejected', documentId: DOC, generation: this.generation, opId: batch.opId, reason: 'stale-permission' });
      }
      const existing = this.rows.find((row) => row.batch.opId === batch.opId);
      if (existing) {
        return socket.deliver({ kind: 'batchAccepted', documentId: DOC, generation: this.generation, opId: batch.opId, seq: existing.seq, stateHash: existing.stateHash });
      }
      const result = applyOps(this.state, batch, this.seq + 1);
      if (result.status === 'rejected') {
        return socket.deliver({ kind: 'batchRejected', documentId: DOC, generation: this.generation, opId: batch.opId, reason: 'invalid', rejection: result.rejection });
      }
      const bytes = encodeBatch(batch);
      const row = { seq: this.seq + 1, batch, bytes, stateHash: chain(this.stateHash, hashOf(bytes)) };
      this.rows.push(row);
      socket.deliver({ kind: 'batchAccepted', documentId: DOC, generation: this.generation, opId: batch.opId, seq: row.seq, stateHash: row.stateHash });
      if (this.broadcastHeads) for (const peer of this.sockets) peer.deliver(this.headFrame(row));
    }
  }

  hello(socket: FakeSocket, cursor: { generation: number; serverSeq: number } | null) {
    const head = { documentId: DOC, access: 'editor', generation: this.generation, serverSeq: this.seq, stateHash: this.stateHash };
    if (cursor && cursor.generation === this.generation && cursor.serverSeq <= this.seq) {
      if (cursor.serverSeq === this.seq) return socket.deliver({ kind: 'accepted', ...head });
      const batches = this.rows.slice(cursor.serverSeq).map((row) => ({
        batch: { seq: row.seq, opId: row.batch.opId, actorId: 'user', ops: row.batch.ops },
        stateHash: row.stateHash,
        author: { kind: 'user' },
      }));
      return socket.deliver({ kind: 'missingBatches', ...head, batches, complete: true });
    }
    const bytes = this.snapshotBytes();
    socket.deliver({
      kind: 'snapshotPointer',
      ...head,
      digest: hashOf(bytes),
      byteLength: bytes.byteLength,
      url: `/rpc/documents/${DOC}/snapshot?generation=${this.generation}&serverSeq=${this.seq}`,
    });
  }

  snapshotBytes() {
    return encodeCompactSnapshotEnvelope(encodeSnapshot(this.state), new Uint8Array());
  }

  /** The HTTP side: the snapshot and the `/updates` replay pages. */
  readonly fetch = vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/snapshot')) {
      return new Response(this.snapshotBytes() as Uint8Array<ArrayBuffer>, { status: 200 });
    }
    if (url.pathname.endsWith('/updates')) {
      const afterSeq = Number(url.searchParams.get('afterSeq'));
      const items = this.rows.slice(afterSeq, afterSeq + 64).map((row) => ({
        serverSeq: row.seq,
        generation: this.generation,
        updateId: row.batch.opId,
        updateHash: hashOf(row.bytes),
        stateHash: row.stateHash,
        byteLength: row.bytes.byteLength,
        update: encodeBase64(row.bytes),
        author: { kind: 'user' },
      }));
      return Response.json({
        documentId: DOC,
        generation: this.generation,
        headSeq: this.seq,
        headStateHash: this.stateHash,
        items,
        nextSeq: items.at(-1)?.serverSeq ?? afterSeq,
        hasMore: afterSeq + items.length < this.seq,
      });
    }
    return new Response(null, { status: 404 });
  });
}

class FakeSocket implements WorkspaceRealtimeSocket {
  readyState = 0;
  private readonly listeners = new Map<string, Set<(event: unknown) => void>>();
  readonly server: FakeServer;
  constructor(server: FakeServer) {
    this.server = server;
    server.sockets.add(this);
    queueMicrotask(() => {
      this.readyState = 1;
      this.emit('open', {});
    });
  }
  addEventListener(type: string, listener: (event: unknown) => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }
  removeEventListener(type: string, listener: (event: unknown) => void) {
    this.listeners.get(type)?.delete(listener);
  }
  emit(type: string, event: unknown) {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event);
  }
  send(data: string) {
    const frame = JSON.parse(data) as Record<string, unknown>;
    queueMicrotask(() => this.server.receive(this, frame));
  }
  deliver(frame: unknown) {
    if (this.readyState !== 1) return;
    queueMicrotask(() => this.emit('message', { data: JSON.stringify(frame) }));
  }
  close(code = 1000, reason = '') {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.server.sockets.delete(this);
    queueMicrotask(() => this.emit('close', { code, reason }));
  }
}

/** A client over a real `CompactDocument` whose outbox is the client itself. */
function connect(server: FakeServer, extra: Partial<CompactRealtimeClientOptions> = {}) {
  const head = createWorkspaceHeadController(DOC);
  const sockets: FakeSocket[] = [];
  const rejected: CompactBatchRejection[] = [];
  let document: CompactDocument | null = null;
  const client = createCompactRealtimeClient({
    documentId: DOC,
    endpoint: ENDPOINT,
    webSocketProtocols: ['crystal-workspace-v4', 'proof'],
    head,
    document: null,
    fetch: server.fetch,
    webSocketFactory: () => {
      const socket = new FakeSocket(server);
      sockets.push(socket);
      return socket;
    },
    reconnectBackoff: { schedule: (reconnect) => { queueMicrotask(reconnect); return () => {}; }, reset: () => {} },
    gapReplayDelayMs: 0,
    loadSnapshot: ({ compact, pending, sameGeneration }) => {
      document = CompactDocument.fromSnapshot(compact, { outbox: client.outbox });
      if (sameGeneration && pending.length > 0) document.restorePending(pending);
      return document;
    },
    onBatchRejected: (rejection) => rejected.push(rejection),
    ...extra,
  });
  return {
    client,
    head,
    sockets,
    rejected,
    get document(): CompactDocument {
      if (!document) throw new Error('no document yet');
      return document;
    },
  };
}

const page = (id: string): ClientBatch => ({ opId: `seed-${id}`, baseSeq: 0, ops: [{ op: 'create', kind: 'page', id, props: { 'sys:name': id, 'sys:placement': { parentId: null, index: 'a0' } } }] });
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const until = async (check: () => boolean) => vi.waitFor(() => expect(check()).toBe(true));

describe('compact realtime client (v4)', () => {
  it('loads a document it has never seen from the snapshot, then sends, and acknowledges, a local batch', async () => {
    const server = new FakeServer();
    server.commit(page('p1'));
    const a = connect(server);
    await a.client.start();
    expect(a.document.exists('page', 'p1')).toBe(true);
    expect(a.client.cursor).toEqual({ generation: 1, serverSeq: 1, stateHash: server.stateHash });

    a.document.transact('test', () => a.document.set('page', 'p1', 'sys:name', 'Renamed'));
    expect(a.document.pendingBatches).toHaveLength(1);
    await until(() => a.document.pendingBatches.length === 0);
    expect(server.state.get('page', 'p1', 'sys:name')).toBe('Renamed');
    expect(a.document.committed.get('page', 'p1', 'sys:name')).toBe('Renamed');
    expect(a.client.cursor).toEqual({ generation: 1, serverSeq: 2, stateHash: server.stateHash });
    expect(a.head.store.getSnapshot()).toMatchObject({ connectivity: 'online', serverSequence: 2, stateHash: server.stateHash });
  });

  it('applies another client\'s batches as they are broadcast', async () => {
    const server = new FakeServer();
    server.commit(page('p1'));
    const a = connect(server);
    const b = connect(server);
    await Promise.all([a.client.start(), b.client.start()]);
    a.document.transact('test', () => a.document.set('page', 'p1', 'sys:name', 'From A'));
    await until(() => b.document.get('page', 'p1', 'sys:name') === 'From A');
    await until(() => a.document.pendingBatches.length === 0);
    expect(b.client.cursor?.serverSeq).toBe(2);
    expect(a.client.cursor?.serverSeq).toBe(2);
  });

  it('drops a refused batch from the document and reports its typed rejection', async () => {
    const server = new FakeServer();
    server.commit(page('p1'));
    const a = connect(server);
    await a.client.start();
    // Another client deletes the page; this one writes into it before hearing of that.
    server.broadcastHeads = false;
    server.commit({ opId: 'other-delete', baseSeq: 1, ops: [{ op: 'tombstone', kind: 'page', id: 'p1' }] });
    a.document.transact('test', () =>
      a.document.create('node', 'n1', { 'sys:type': 'rect', 'sys:placement': { parentId: 'p1', parentKind: 'page', index: 'a0' } }),
    );
    expect(a.document.exists('node', 'n1')).toBe(true);
    await until(() => a.rejected.length === 1);
    expect(a.rejected[0]).toMatchObject({ reason: 'invalid', rejection: { code: 'deleted-parent' } });
    expect(a.document.pendingBatches).toHaveLength(0);
    expect(a.document.exists('node', 'n1')).toBe(false);
  });

  it('resumes by cursor after a drop: catches up on missed rows and resends what is still pending, once', async () => {
    const server = new FakeServer();
    server.commit(page('p1'));
    server.commit(page('p2'));
    const a = connect(server);
    await a.client.start();
    // The socket dies; meanwhile another client writes and this one edits offline.
    a.sockets.at(-1)!.close(1006);
    await settle();
    server.broadcastHeads = false;
    server.commit({ opId: 'other-1', baseSeq: 2, ops: [{ op: 'set', kind: 'page', id: 'p2', key: 'sys:name', value: 'Theirs' }] });
    server.broadcastHeads = true;
    a.document.transact('test', () => a.document.set('page', 'p1', 'sys:name', 'Mine'));
    await until(() => a.document.pendingBatches.length === 0 && a.client.cursor?.serverSeq === 4);
    expect(a.document.get('page', 'p2', 'sys:name')).toBe('Theirs');
    expect(server.state.get('page', 'p1', 'sys:name')).toBe('Mine');
    // Hello carried the cursor, never a snapshot request.
    expect(server.fetch.mock.calls.filter(([url]) => String(url).includes('/snapshot'))).toHaveLength(1);
    expect(server.rows.filter((row) => row.batch.ops.some((op) => op.op === 'set' && op.id === 'p1'))).toHaveLength(1);
  });

  it('answers a resend of an already-landed batch with its original sequence', async () => {
    const server = new FakeServer();
    server.commit(page('p1'));
    const a = connect(server);
    await a.client.start();
    // The server lands the batch but the acknowledgement never reaches the client.
    const socket = a.sockets.at(-1)!;
    const realDeliver = socket.deliver.bind(socket);
    socket.deliver = (frame) => {
      if ((frame as { kind: string }).kind === 'batchAccepted') {
        socket.close(1006);
        return;
      }
      realDeliver(frame);
    };
    server.broadcastHeads = false;
    a.document.transact('test', () => a.document.set('page', 'p1', 'sys:name', 'Once'));
    server.broadcastHeads = true;
    await until(() => a.document.pendingBatches.length === 0);
    expect(server.rows).toHaveLength(2);
    expect(a.client.cursor?.serverSeq).toBe(2);
  });

  it('replays a head it was told about without the batch over HTTP', async () => {
    const server = new FakeServer();
    server.commit(page('p1'));
    const a = connect(server);
    await a.client.start();
    server.inlineHeads = false;
    server.commit({ opId: 'other-1', baseSeq: 1, ops: [{ op: 'set', kind: 'page', id: 'p1', key: 'sys:name', value: 'Replayed' }] });
    await until(() => a.document.get('page', 'p1', 'sys:name') === 'Replayed');
    expect(server.fetch.mock.calls.some(([url]) => String(url).includes('/updates?'))).toBe(true);
    expect(a.client.cursor).toEqual({ generation: 1, serverSeq: 2, stateHash: server.stateHash });
  });

  it('closes an out-of-order gap: its own acknowledgement before another client\'s earlier row', async () => {
    const server = new FakeServer();
    server.commit(page('p1'));
    const a = connect(server);
    await a.client.start();
    // Row 2 (another client) is committed but its broadcast is lost; row 3 is this client's.
    server.broadcastHeads = false;
    server.commit({ opId: 'other-1', baseSeq: 1, ops: [{ op: 'set', kind: 'page', id: 'p1', key: 'sys:name', value: 'Theirs' }] });
    a.document.transact('test', () => a.document.create('page', 'p2', { 'sys:name': 'Mine', 'sys:placement': { parentId: null, index: 'a1' } }));
    await until(() => a.client.cursor?.serverSeq === 3);
    expect(a.document.get('page', 'p1', 'sys:name')).toBe('Theirs');
    expect(a.document.committed.exists('page', 'p2')).toBe(true);
  });

  it('applies an answer only once the document\'s transaction has closed', async () => {
    const server = new FakeServer();
    server.commit(page('p1'));
    let inTransaction = false;
    const calls: string[] = [];
    let real: CompactDocument | null = null;
    const proxy: CompactRealtimeDocument = {
      get pendingBatches() {
        return real!.pendingBatches;
      },
      get inTransaction() {
        return inTransaction;
      },
      resendPending: () => real!.resendPending(),
      acknowledge: (opId, seq) => {
        calls.push(`ack:${inTransaction}`);
        return real!.acknowledge(opId, seq);
      },
      reject: (opId, rejection) => real!.reject(opId, rejection),
      applyRemote: (batch) => real!.applyRemote(batch),
    };
    const a = connect(server, {
      loadSnapshot: ({ compact }) => {
        real = CompactDocument.fromSnapshot(compact, { outbox: a.client.outbox });
        return proxy;
      },
    });
    await a.client.start();
    real!.transact('test', () => real!.set('page', 'p1', 'sys:name', 'X'));
    inTransaction = true;
    await settle();
    await settle();
    expect(calls).toEqual([]);
    inTransaction = false;
    await until(() => calls.length === 1);
    expect(calls).toEqual(['ack:false']);
  });

  it('hands a Yjs document back to the v3 client', async () => {
    const server = new FakeServer();
    server.hello = (socket) => socket.close(COMPACT_REALTIME_CLOSE_CODE.formatMismatch, YJS_DOCUMENT_CLOSE_REASON);
    const onFormatMismatch = vi.fn();
    const a = connect(server, { onFormatMismatch });
    await expect(a.client.start()).rejects.toThrow('DOCUMENT_FORMAT_YJS');
    expect(onFormatMismatch).toHaveBeenCalledOnce();
  });

  it('loads a fresh snapshot when the generation changes under it, voiding nothing it can keep', async () => {
    const server = new FakeServer();
    server.commit(page('p1'));
    const loads: { generation: number; sameGeneration: boolean }[] = [];
    let document: CompactDocument | null = null;
    const a = connect(server, {
      loadSnapshot: (load) => {
        loads.push({ generation: load.generation, sameGeneration: load.sameGeneration });
        document = CompactDocument.fromSnapshot(load.compact, { outbox: a.client.outbox });
        return document;
      },
    });
    await a.client.start();
    server.generation = 2;
    for (const socket of server.sockets) socket.deliver({ kind: 'snapshotRequired', documentId: DOC, generation: 2 });
    await until(() => loads.length === 2);
    expect(loads).toEqual([
      { generation: 1, sameGeneration: false },
      { generation: 2, sameGeneration: false },
    ]);
    expect(a.client.cursor).toMatchObject({ generation: 2, serverSeq: 1 });
    void document;
  });
});

describe('compact rejection notice', () => {
  it('names what happened to the user, not the code', async () => {
    const { compactRejectionMessage } = await import('@/features/editor/core/workspace/compactBatchRejectionNotice');
    expect(
      compactRejectionMessage({ opId: 'o', reason: 'invalid', rejection: { code: 'deleted-parent', opIndex: 0, message: 'x' } }),
    ).toMatch(/someone else removed/);
    expect(compactRejectionMessage({ opId: 'o', reason: 'forbidden', rejection: null })).toMatch(/no longer edit/);
  });
});
