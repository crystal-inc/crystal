import { describe, expect, it, vi } from 'vitest';
import {
  COMPACT_REALTIME_CLOSE_CODE,
  YJS_DOCUMENT_CLOSE_REASON,
  type CollaborationReceipt,
  type CollaborationState,
} from '@repo/api-contracts';
import type { ClientBatch } from '@repo/document-ops';
import { CompactDocument } from '@repo/engine/compact';
import {
  createCompactRealtimeClient,
  type CompactBatchRejection,
  type CompactCollaborationPort,
  type CompactRealtimeClientOptions,
  type CompactRealtimeDocument,
} from '@/features/editor/core/workspace/compactRealtimeClient';
import { createWorkspaceHeadController } from '@/features/editor/core/workspace/workspaceHead';
import type { WorkspaceRealtimeSocket } from '@/features/editor/core/workspace/workspaceRealtimeClient';
import { DOC, ENDPOINT, FakeServer, FakeSocket } from './_compactFakeServer';

/** A client over a real `CompactDocument` whose outbox is the client itself. */
function connect(
  server: FakeServer,
  extra: Partial<CompactRealtimeClientOptions> = {},
) {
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
    reconnectBackoff: {
      schedule: (reconnect) => {
        queueMicrotask(reconnect);
        return () => {};
      },
      reset: () => {},
    },
    gapReplayDelayMs: 0,
    loadSnapshot: ({ compact, pending, sameGeneration }) => {
      document = CompactDocument.fromSnapshot(compact, {
        outbox: client.outbox,
      });
      if (sameGeneration && pending.length > 0)
        document.restorePending(pending);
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

const page = (id: string): ClientBatch => ({
  opId: `seed-${id}`,
  baseSeq: 0,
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
});
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const until = async (check: () => boolean) =>
  vi.waitFor(() => expect(check()).toBe(true));

describe('compact realtime client (v4)', () => {
  it.each([1006, 4401])(
    'keeps first admission pending across a transient access failure after close %s',
    async (closeCode) => {
      const server = new FakeServer();
      vi.spyOn(server, 'hello').mockImplementationOnce((socket) =>
        socket.close(closeCode, 'Interrupted before the first hello completed'),
      );
      const refreshAccess = vi
        .fn()
        .mockRejectedValueOnce(new TypeError('Network unavailable'))
        .mockResolvedValue(undefined);
      const a = connect(server, {
        refreshAccess,
        reauthorizeWebSocketProtocols: async () => [
          'crystal-workspace-v4',
          'rotated-proof',
        ],
      });
      try {
        await expect(a.client.start()).resolves.toBeUndefined();
        expect(a.head.store.getSnapshot().connectivity).toBe('online');
        expect(refreshAccess).toHaveBeenCalledTimes(2);
        expect(a.sockets).toHaveLength(2);
        // The recovered admission must also be usable by subsequent callers.
        await expect(a.client.retryConnection()).resolves.toBeUndefined();
        await until(
          () =>
            a.sockets.length === 3 &&
            a.head.store.getSnapshot().connectivity === 'online',
        );
      } finally {
        await a.client.dispose();
      }
    },
  );

  it('reports a terminal rejection after a retried first admission without leaking a background rejection', async () => {
    const server = new FakeServer();
    vi.spyOn(server, 'hello')
      .mockImplementationOnce((socket) =>
        socket.close(1006, 'Interrupted before admission'),
      )
      .mockImplementationOnce((socket) => socket.close(4403, 'Access revoked'));
    const a = connect(server, { refreshAccess: async () => {} });
    try {
      await expect(a.client.start()).rejects.toThrow('SESSION_REVOKED');
      expect(a.head.store.getSnapshot().connectivity).toBe('revoked');
      await settle();
      expect(a.sockets).toHaveLength(2);
    } finally {
      await a.client.dispose();
    }
  });

  it('settles first admission on disposal and ignores a late background access result', async () => {
    const server = new FakeServer();
    vi.spyOn(server, 'hello').mockImplementationOnce((socket) =>
      socket.close(1006, 'Interrupted before admission'),
    );
    let finishAccess = () => {};
    const refreshAccess = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishAccess = resolve;
        }),
    );
    const a = connect(server, { refreshAccess });
    const admission = expect(a.client.start()).rejects.toThrow(
      'REALTIME_CLIENT_DISPOSED',
    );
    try {
      await until(() => refreshAccess.mock.calls.length === 1);
      await a.client.dispose();
      await admission;
      finishAccess();
      await settle();
      expect(a.sockets).toHaveLength(1);
      expect(a.head.store.getSnapshot().connectivity).toBe('offline');
    } finally {
      finishAccess();
      await a.client.dispose();
    }
  });

  it('retries a failed access recheck before admitting the reconnected socket', async () => {
    const refreshAccess = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Network unavailable'))
      .mockResolvedValue(undefined);
    const a = connect(new FakeServer(), { refreshAccess });
    await a.client.start();
    expect(refreshAccess).not.toHaveBeenCalled();
    a.sockets[0]!.close(1006, 'Network interrupted');
    await until(
      () =>
        refreshAccess.mock.calls.length === 2 &&
        a.sockets.length === 2 &&
        a.head.store.getSnapshot().connectivity === 'online',
    );
    expect(refreshAccess).toHaveBeenNthCalledWith(1, 'reconnect');
    expect(refreshAccess).toHaveBeenNthCalledWith(2, 'reconnect');
    await a.client.dispose();
  });

  it('does not open a stale socket after a newer access recheck has completed', async () => {
    let release = () => {};
    const pendingRead = new Promise<void>((resolve) => {
      release = resolve;
    });
    const refreshAccess = vi
      .fn()
      .mockImplementationOnce(() => pendingRead)
      .mockResolvedValue(undefined);
    const a = connect(new FakeServer(), { refreshAccess });
    await a.client.start();
    const superseded = a.client.retryConnection();
    await until(() => refreshAccess.mock.calls.length === 1);
    await a.client.retryConnection();
    await until(() => a.sockets.length === 2);
    release();
    await superseded;
    await settle();
    expect(a.sockets).toHaveLength(2);
    expect(a.head.store.getSnapshot().connectivity).toBe('online');
    await a.client.dispose();
  });

  it('ignores credential rotation superseded by a newer connection attempt', async () => {
    let finishRotation: (
      protocols: readonly [string, ...string[]],
    ) => void = () => {};
    const reauthorizeWebSocketProtocols = vi.fn(
      () =>
        new Promise<readonly [string, ...string[]]>((resolve) => {
          finishRotation = resolve;
        }),
    );
    const refreshAccess = vi.fn().mockResolvedValue(undefined);
    const a = connect(new FakeServer(), {
      refreshAccess,
      reauthorizeWebSocketProtocols,
    });
    await a.client.start();
    a.sockets[0]!.close(4401, 'Credential expired');
    await until(() => reauthorizeWebSocketProtocols.mock.calls.length === 1);
    await a.client.retryConnection();
    await until(() => a.sockets.length === 2);
    finishRotation(['crystal-workspace-v4', 'rotated-proof']);
    await settle();
    expect(a.sockets).toHaveLength(2);
    expect(refreshAccess).toHaveBeenCalledOnce();
    expect(a.head.store.getSnapshot().connectivity).toBe('online');
    await a.client.dispose();
  });

  it('loads a document it has never seen from the snapshot, then sends, and acknowledges, a local batch', async () => {
    const server = new FakeServer();
    server.commit(page('p1'));
    const a = connect(server);
    await a.client.start();
    expect(a.document.exists('page', 'p1')).toBe(true);
    expect(a.client.cursor).toEqual({
      generation: 1,
      serverSeq: 1,
      stateHash: server.stateHash,
    });

    a.document.transact('test', () =>
      a.document.set('page', 'p1', 'sys:name', 'Renamed'),
    );
    expect(a.document.pendingBatches).toHaveLength(1);
    await until(() => a.document.pendingBatches.length === 0);
    expect(server.state.get('page', 'p1', 'sys:name')).toBe('Renamed');
    expect(a.document.committed.get('page', 'p1', 'sys:name')).toBe('Renamed');
    expect(a.client.cursor).toEqual({
      generation: 1,
      serverSeq: 2,
      stateHash: server.stateHash,
    });
    expect(a.head.store.getSnapshot()).toMatchObject({
      connectivity: 'online',
      serverSequence: 2,
      stateHash: server.stateHash,
    });
  });

  it("applies another client's batches as they are broadcast", async () => {
    const server = new FakeServer();
    server.commit(page('p1'));
    const a = connect(server);
    const b = connect(server);
    await Promise.all([a.client.start(), b.client.start()]);
    a.document.transact('test', () =>
      a.document.set('page', 'p1', 'sys:name', 'From A'),
    );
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
    server.commit({
      opId: 'other-delete',
      baseSeq: 1,
      ops: [{ op: 'tombstone', kind: 'page', id: 'p1' }],
    });
    a.document.transact('test', () =>
      a.document.create('node', 'n1', {
        'sys:type': 'rect',
        'sys:placement': { parentId: 'p1', parentKind: 'page', index: 'a0' },
      }),
    );
    expect(a.document.exists('node', 'n1')).toBe(true);
    await until(() => a.rejected.length === 1);
    expect(a.rejected[0]).toMatchObject({
      reason: 'invalid',
      rejection: { code: 'deleted-parent' },
    });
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
    server.commit({
      opId: 'other-1',
      baseSeq: 2,
      ops: [
        { op: 'set', kind: 'page', id: 'p2', key: 'sys:name', value: 'Theirs' },
      ],
    });
    server.broadcastHeads = true;
    a.document.transact('test', () =>
      a.document.set('page', 'p1', 'sys:name', 'Mine'),
    );
    await until(
      () =>
        a.document.pendingBatches.length === 0 &&
        a.client.cursor?.serverSeq === 4,
    );
    expect(a.document.get('page', 'p2', 'sys:name')).toBe('Theirs');
    expect(server.state.get('page', 'p1', 'sys:name')).toBe('Mine');
    // Hello carried the cursor, never a snapshot request.
    expect(
      server.fetch.mock.calls.filter(([url]) =>
        String(url).includes('/snapshot'),
      ),
    ).toHaveLength(1);
    expect(
      server.rows.filter((row) =>
        row.batch.ops.some((op) => op.op === 'set' && op.id === 'p1'),
      ),
    ).toHaveLength(1);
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
    a.document.transact('test', () =>
      a.document.set('page', 'p1', 'sys:name', 'Once'),
    );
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
    server.commit({
      opId: 'other-1',
      baseSeq: 1,
      ops: [
        {
          op: 'set',
          kind: 'page',
          id: 'p1',
          key: 'sys:name',
          value: 'Replayed',
        },
      ],
    });
    await until(() => a.document.get('page', 'p1', 'sys:name') === 'Replayed');
    expect(
      server.fetch.mock.calls.some(([url]) =>
        String(url).includes('/updates?'),
      ),
    ).toBe(true);
    expect(a.client.cursor).toEqual({
      generation: 1,
      serverSeq: 2,
      stateHash: server.stateHash,
    });
  });

  it('catches up silently after disconnecting during a gap fetch', async () => {
    const server = new FakeServer();
    server.commit(page('p1'));
    server.inlineHeads = false;
    const observeRemoteCommit = vi.fn((_, apply: () => void) => apply());
    let gapSignal: AbortSignal | null | undefined;
    const a = connect(server, {
      observeRemoteCommit,
      fetch(input, init) {
        if (!String(input).includes('/updates?') || gapSignal)
          return server.fetch(input);
        gapSignal = init?.signal;
        return new Promise<Response>((_, reject) => {
          gapSignal?.addEventListener(
            'abort',
            () => reject(gapSignal?.reason),
            { once: true },
          );
        });
      },
    });
    const connectivity: string[] = [];
    const release = a.head.store.subscribe(() => {
      connectivity.push(a.head.store.getSnapshot().connectivity);
    });
    try {
      await a.client.start();
      server.commit(page('p2'), {
        kind: 'agent',
        runId: 'turn',
        onBehalfOf: 'user',
      });
      await until(() => gapSignal !== undefined);
      a.sockets.at(-1)!.close(1006);
      await until(() => a.client.cursor?.serverSeq === 2);
      expect(connectivity).not.toContain('failed');
      expect(observeRemoteCommit).not.toHaveBeenCalled();
      expect(a.document.committed.exists('page', 'p2')).toBe(true);
    } finally {
      release();
      await a.client.dispose();
    }
  });

  it("closes an out-of-order gap: its own acknowledgement before another client's earlier row", async () => {
    const server = new FakeServer();
    server.commit(page('p1'));
    const a = connect(server);
    await a.client.start();
    // Row 2 (another client) is committed but its broadcast is lost; row 3 is this client's.
    server.broadcastHeads = false;
    server.commit({
      opId: 'other-1',
      baseSeq: 1,
      ops: [
        { op: 'set', kind: 'page', id: 'p1', key: 'sys:name', value: 'Theirs' },
      ],
    });
    a.document.transact('test', () =>
      a.document.create('page', 'p2', {
        'sys:name': 'Mine',
        'sys:placement': { parentId: null, index: 'a1' },
      }),
    );
    await until(() => a.client.cursor?.serverSeq === 3);
    expect(a.document.get('page', 'p1', 'sys:name')).toBe('Theirs');
    expect(a.document.committed.exists('page', 'p2')).toBe(true);
  });

  it("applies an answer only once the document's transaction has closed", async () => {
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
        real = CompactDocument.fromSnapshot(compact, {
          outbox: a.client.outbox,
        });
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
    server.hello = (socket) =>
      socket.close(
        COMPACT_REALTIME_CLOSE_CODE.formatMismatch,
        YJS_DOCUMENT_CLOSE_REASON,
      );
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
        loads.push({
          generation: load.generation,
          sameGeneration: load.sameGeneration,
        });
        document = CompactDocument.fromSnapshot(load.compact, {
          outbox: a.client.outbox,
        });
        return document;
      },
    });
    await a.client.start();
    server.generation = 2;
    for (const socket of server.sockets)
      socket.deliver({
        kind: 'snapshotRequired',
        documentId: DOC,
        generation: 2,
      });
    await until(() => loads.length === 2);
    expect(loads).toEqual([
      { generation: 1, sameGeneration: false },
      { generation: 2, sameGeneration: false },
    ]);
    expect(a.client.cursor).toMatchObject({ generation: 2, serverSeq: 1 });
    void document;
  });
});

describe('compact realtime client robustness', () => {
  it('retries a rate-limited batch instead of dropping it, keeping later batches behind it', async () => {
    const server = new FakeServer();
    server.commit(page('p1'));
    const a = connect(server, { rateLimitRetryMs: 150 });
    await a.client.start();
    server.rateLimitNext = 1;
    a.document.transact('test', () =>
      a.document.set('page', 'p1', 'sys:name', 'First'),
    );
    await until(() => server.batchFrames.length >= 1);
    await settle();
    // Paused: the later batch is held, not sent ahead of the refused one.
    a.document.transact('test', () =>
      a.document.set('page', 'p1', 'sys:name', 'Second'),
    );
    await settle();
    expect(server.batchFrames).toHaveLength(1);
    await until(() => a.document.pendingBatches.length === 0);
    expect(a.rejected).toEqual([]);
    expect(server.state.get('page', 'p1', 'sys:name')).toBe('Second');
    // The refused batch landed before the one made after it.
    expect(server.rows.slice(1).map((row) => row.batch.ops[0])).toMatchObject([
      { value: 'First' },
      { value: 'Second' },
    ]);
  });

  it('reconnects when the socket never opens, and when the hello is never answered', async () => {
    const server = new FakeServer();
    server.commit(page('p1'));
    let attempts = 0;
    const silentHello = server.hello.bind(server);
    const a = connect(server, {
      connectTimeoutMs: 10,
      firstFrameTimeoutMs: 10,
      webSocketFactory: () => {
        attempts += 1;
        if (attempts === 1) return new NeverOpenSocket();
        const socket = new FakeSocket(server);
        a.sockets.push(socket);
        return socket;
      },
    });
    // The second socket opens but its hello goes unanswered; the third is answered.
    let hellos = 0;
    server.hello = (socket, cursor) => {
      hellos += 1;
      if (hellos === 1) return;
      silentHello(socket, cursor);
    };
    await a.client.start();
    expect(attempts).toBe(3);
    expect(a.document.exists('page', 'p1')).toBe(true);
  });

  it('reconnects after a rate-limited hello instead of giving up', async () => {
    const server = new FakeServer();
    server.commit(page('p1'));
    const realHello = server.hello.bind(server);
    let hellos = 0;
    server.hello = (socket, cursor) => {
      hellos += 1;
      if (hellos === 1)
        return socket.deliver({ kind: 'rejected', reason: 'rate-limited' });
      realHello(socket, cursor);
    };
    const a = connect(server);
    await a.client.start();
    expect(hellos).toBe(2);
    expect(a.head.store.getSnapshot().connectivity).toBe('online');
  });

  it('holds a batch until the images it may name are published', async () => {
    const server = new FakeServer();
    server.commit(page('p1'));
    let publish!: () => void;
    const published = new Promise<void>((resolve) => (publish = resolve));
    const a = connect(server, { whenImagesPublished: () => published });
    await a.client.start();
    a.document.transact('test', () =>
      a.document.set('page', 'p1', 'sys:name', 'With image'),
    );
    await settle();
    await settle();
    expect(server.batchFrames).toHaveLength(0);
    publish();
    await until(() => a.document.pendingBatches.length === 0);
    expect(server.batchFrames).toHaveLength(1);
  });

  it("carries an authored gesture on its batch and finishes it with the batch's receipt", async () => {
    const server = new FakeServer();
    server.commit(page('p1'));
    const association = { viewId: 'main', gestureId: 'g1' };
    const captured = new Map<string, typeof association>();
    let finish: ((receipt: CollaborationReceipt) => void) | undefined;
    let send: ((state: CollaborationState | null) => void) | undefined;
    const state = {
      seq: 1,
      views: [{ viewId: 'main', pageId: 'p1', gesture: { id: 'g1' } }],
    } as unknown as CollaborationState;
    const collaboration: CompactCollaborationPort = {
      attachTransport(nextSend, nextFinish) {
        send = nextSend;
        finish = nextFinish;
        return () => undefined;
      },
      getLocalState: () => state,
      receive: vi.fn(),
      captureQueuedUpdate: (updateId, origin) => {
        if (origin !== 'authored') return null;
        captured.set(updateId, association);
        return association;
      },
      queuedAssociation: (updateId) => captured.get(updateId),
      acknowledgeQueuedUpdate: (receipt) => {
        const owner = captured.get(receipt.updateId);
        if (owner) finish?.({ ...receipt, ...owner, connectionId: 'c1' });
      },
      publishApplied: vi.fn(),
      connectionLost: vi.fn(),
    };
    const a = connect(server, { collaboration, batchOrigin: () => 'authored' });
    await a.client.start();
    expect(send).toBeDefined();
    a.document.transact('test', () =>
      a.document.set('page', 'p1', 'sys:name', 'Dragged'),
    );
    await until(() => a.document.pendingBatches.length === 0);
    const batch = server.batchFrames[0] as {
      batch: ClientBatch;
      gesture?: unknown;
    };
    expect(batch.gesture).toEqual(association);
    await until(() =>
      server.collaborationFrames.some((frame) => frame.event === 'finish'),
    );
    const receipt = server.collaborationFrames.find(
      (frame) => frame.event === 'finish',
    )!;
    expect(receipt).toMatchObject({
      updateId: batch.batch.opId,
      serverSeq: 2,
      generation: 1,
      viewId: 'main',
      gestureId: 'g1',
    });
  });
});

/** A socket that never opens (a connection the browser leaves hanging). */
class NeverOpenSocket implements WorkspaceRealtimeSocket {
  readyState = 0;
  addEventListener() {}
  removeEventListener() {}
  send() {}
  close() {
    this.readyState = 3;
  }
}

describe('compact rejection notice', () => {
  it('names what happened to the user, not the code', async () => {
    const { compactRejectionMessage } =
      await import('@/features/editor/core/workspace/compactBatchRejectionNotice');
    expect(
      compactRejectionMessage({
        opId: 'o',
        reason: 'invalid',
        rejection: { code: 'deleted-parent', opIndex: 0, message: 'x' },
      }),
    ).toMatch(/someone else removed/);
    expect(
      compactRejectionMessage({
        opId: 'o',
        reason: 'forbidden',
        rejection: null,
      }),
    ).toMatch(/no longer edit/);
  });
});
