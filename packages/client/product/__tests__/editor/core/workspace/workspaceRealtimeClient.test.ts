import { createReconnectBackoff } from '@/shared/sync/retryBackoff';
import { LocalScene } from '@repo/engine/scene';
import { SceneGeometryProjection, SceneGeometrySystem } from '@repo/renderer';
import { createDefaultGeometryStages } from '@repo/renderer/geometry-projection';
import { createNode, textSchema } from '@repo/engine/nodes';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { publishCurrentCanvasEngine } from '@/features/editor/core/engine/currentCanvasEngine';
import { suspendAutomaticGeometry } from '@/features/editor/core/engine/automaticGeometryPolicy';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { WORKSPACE_SCHEMA_UPGRADE_ORIGIN } from '@repo/workspace/migrations';
import {
  inspectLocalWorkspaceTransaction,
  inspectRawWorkspaceUpdateProtection,
  type WorkspaceDoc,
} from '@repo/workspace';
import { sha256 } from '@repo/shared';
import * as Y from 'yjs';
import {
  WorkspaceRealtimeProtocolError,
  chainStateHash,
  createWorkspaceRealtimeClient,
  type WorkspaceRealtimeSocket,
  type WorkspaceRealtimeClientOptions,
} from '@/features/editor/core/workspace/workspaceRealtimeClient';
import { createWorkspaceHeadController } from '@/features/editor/core/workspace/workspaceHead';
import { DocumentUpdateRejectedError } from '@/features/editor/core/workspace/documentSync/documentUpdateRejected';
import { createBrowserAuthSession } from '@/features/auth/authSession';
import { createPasswordAuthApi } from '@/features/auth/api/passwordAuthApi';
import {
  BASE_URL,
  createFakeAuthServer,
} from '../../../features/auth/_fakeAuthServer';
import { createMemorySessionCarrier } from '../../../features/auth/_memorySessionCarrier';

vi.mock('@/shared/stores/theme', () => ({
  useAppThemeStore: { getState: () => ({ theme: 'light' }) },
}));

vi.mock('@repo/workspace', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@repo/workspace')>();
  return {
    ...actual,
    inspectRawWorkspaceUpdateProtection: vi.fn(
      actual.inspectRawWorkspaceUpdateProtection,
    ),
    inspectLocalWorkspaceTransaction: vi.fn(
      actual.inspectLocalWorkspaceTransaction,
    ),
  };
});

vi.mock('@repo/shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@repo/shared')>();
  return { ...actual, sha256: vi.fn(actual.sha256) };
});

import { getWorkspaceCollaboration } from '@/features/editor/core/workspace/collaboration/documentPresence';

const documentId = 'document-1';
const digest = (fill: string) => `sha256:${fill.repeat(64)}`;

class FakeSocket implements WorkspaceRealtimeSocket {
  readyState = 0;
  bufferedAmount = 0;
  readonly sent: string[] = [];
  readonly closeCalls: Array<
    readonly [number | undefined, string | undefined]
  > = [];
  private readonly listeners = new Map<string, Set<(event: never) => void>>();

  addEventListener(type: string, listener: (event: never) => void): void {
    const listeners = this.listeners.get(type) ?? new Set();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type: string, listener: (event: never) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.closeCalls.push([code, reason]);
    this.readyState = 3;
  }

  open(): void {
    this.readyState = 1;
    this.emit('open', {});
  }

  message(value: unknown): void {
    this.emit('message', { data: JSON.stringify(value) });
  }

  serverClose(code = 1006, reason = ''): void {
    this.readyState = 3;
    this.emit('close', { code, reason });
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }

  private emit(type: string, event: unknown): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      listener(event as never);
    }
  }
}

const docs: WorkspaceDoc[] = [];

async function openDoc(id = documentId): Promise<WorkspaceDoc> {
  const doc = await WorkspaceTesting.open({ workspaceId: id });
  docs.push(doc);
  return doc;
}

afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(docs.splice(0).map((doc) => doc.destroy()));
});

function accepted(
  doc: WorkspaceDoc,
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  const full = Y.encodeStateAsUpdate(doc.ydoc);
  const stateVector = Y.encodeStateVector(doc.ydoc);
  return {
    kind: 'accepted',
    documentId: doc.id,
    access: 'editor',
    generation: 3,
    currentServerSeq: 5,
    stateHash: digest('a'),
    snapshotUpdateDigest: `sha256:${sha256(full)}`,
    stateVector: toBase64(stateVector),
    sync: toBase64(Y.encodeStateAsUpdate(doc.ydoc, stateVector)),
    ...overrides,
  };
}

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

function captureUpdate(doc: Y.Doc, mutate: () => void): Uint8Array {
  let captured: Uint8Array | null = null;
  const listener = (update: Uint8Array) => {
    captured = update.slice();
  };
  doc.on('update', listener);
  doc.transact(mutate, 'server-test');
  doc.off('update', listener);
  if (!captured) throw new Error('test mutation did not emit an update');
  return captured;
}

function nextStateHash(previous: string, update: Uint8Array): string {
  return `sha256:${sha256(`${previous}\0sha256:${sha256(update)}`)}`;
}

async function startConnected(input: {
  doc: WorkspaceDoc;
  webSocketProtocols?: readonly [string, ...string[]];
  socket?: FakeSocket;
  enqueueLargeUpdate?: WorkspaceRealtimeClientOptions['enqueueLargeUpdate'];
  freezeRealtimeUpdate?: WorkspaceRealtimeClientOptions['freezeRealtimeUpdate'];
  whenImagesPublished?: WorkspaceRealtimeClientOptions['whenImagesPublished'];
  acknowledgeRealtimeUpdate?: WorkspaceRealtimeClientOptions['acknowledgeRealtimeUpdate'];
  fetch?: WorkspaceRealtimeClientOptions['fetch'];
  scheduleReconnect?: WorkspaceRealtimeClientOptions['scheduleReconnect'];
  reconnectBackoff?: WorkspaceRealtimeClientOptions['reconnectBackoff'];
  replayRetryBackoff?: WorkspaceRealtimeClientOptions['replayRetryBackoff'];
  setTimer?: WorkspaceRealtimeClientOptions['setTimer'];
  reauthorizeWebSocketProtocols?: (
    rejected: readonly [string, ...string[]],
  ) => Promise<readonly [string, ...string[]] | null>;
  onCompactDocument?: WorkspaceRealtimeClientOptions['onCompactDocument'];
  access?: 'owner' | 'editor' | 'commenter' | 'viewer';
}) {
  const socket = input.socket ?? new FakeSocket();
  const head = createWorkspaceHeadController(input.doc.id);
  const factory = vi.fn(() => socket);
  let updateOrdinal = 0;
  const client = createWorkspaceRealtimeClient({
    document: input.doc,
    roomId: input.doc.id,
    endpoint: 'wss://crystal.test/realtime/workspace',
    webSocketProtocols: input.webSocketProtocols ?? [
      'crystal-workspace-v2',
      'csrf-proof',
    ],
    head,
    webSocketFactory: factory,
    createUpdateId: vi.fn(() => `update-local-${++updateOrdinal}`),
    scheduleReconnect:
      input.scheduleReconnect ??
      (input.reconnectBackoff ? undefined : () => () => undefined),
    reconnectBackoff: input.reconnectBackoff,
    replayRetryBackoff: input.replayRetryBackoff,
    enqueueLargeUpdate: input.enqueueLargeUpdate,
    freezeRealtimeUpdate: input.freezeRealtimeUpdate,
    whenImagesPublished: input.whenImagesPublished,
    acknowledgeRealtimeUpdate: input.acknowledgeRealtimeUpdate,
    fetch: input.fetch,
    setTimer: input.setTimer,
    reauthorizeWebSocketProtocols: input.reauthorizeWebSocketProtocols,
    onCompactDocument: input.onCompactDocument,
  });
  const started = client.start();
  socket.open();
  socket.message(
    accepted(input.doc, input.access ? { access: input.access } : {}),
  );
  await started;
  return { client, factory, head, socket };
}

/** Records every client timer so a test fires exactly the one it means. */
function timerRecorder() {
  const timers: Array<{
    delay: number;
    fire: () => void;
    cancelled: boolean;
    fired: boolean;
  }> = [];
  return {
    timers,
    setTimer: (callback: () => void, delay: number) => {
      const timer = {
        delay,
        cancelled: false,
        fired: false,
        fire: () => {
          timer.fired = true;
          callback();
        },
      };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
    /** Armed, neither cancelled nor fired yet. */
    live: (delay: number) =>
      timers.filter(
        (timer) => timer.delay === delay && !timer.cancelled && !timer.fired,
      ),
  };
}

type ReplayRow = Readonly<{
  serverSeq: number;
  generation: number;
  updateId: string | null;
  updateHash: string;
  stateHash: string;
  byteLength: number;
  update: string | null;
  bytes: Uint8Array;
}>;

function replayRows(
  updates: ReadonlyArray<
    Readonly<{ bytes: Uint8Array; updateId?: string; inline?: boolean }>
  >,
  firstSeq = 6,
  startHash = digest('a'),
): ReplayRow[] {
  let stateHash = startHash;
  return updates.map((entry, index) => {
    stateHash = nextStateHash(stateHash, entry.bytes);
    return {
      serverSeq: firstSeq + index,
      generation: 3,
      updateId: entry.updateId ?? `replayed-${firstSeq + index}`,
      updateHash: `sha256:${sha256(entry.bytes)}`,
      stateHash,
      byteLength: entry.bytes.byteLength,
      update: entry.inline === false ? null : toBase64(entry.bytes),
      bytes: entry.bytes,
    };
  });
}

function replayServer(
  rows: readonly ReplayRow[],
  options: Readonly<{
    pageStatus?: number;
    rowStatus?: number;
    gate?: Promise<void>;
  }> = {},
) {
  const fetcher = vi.fn(async (input: string, _init?: RequestInit) => {
    await options.gate;
    const url = new URL(input);
    expect(url.origin).toBe('https://crystal.test');
    const row = /\/updates\/(\d+)$/.exec(url.pathname);
    if (row) {
      if (options.rowStatus)
        return new Response(JSON.stringify({ error: 'FORBIDDEN' }), {
          status: options.rowStatus,
        });
      const found = rows.find((item) => item.serverSeq === Number(row[1]))!;
      return new Response(new Uint8Array(found.bytes));
    }
    if (options.pageStatus)
      return new Response(JSON.stringify({ error: 'REPLAY_ERROR' }), {
        status: options.pageStatus,
      });
    const afterSeq = Number(url.searchParams.get('afterSeq'));
    const items = rows
      .filter((item) => item.serverSeq > afterSeq)
      .map(({ bytes: _bytes, ...item }) => item);
    const last = rows.at(-1)!;
    return new Response(
      JSON.stringify({
        documentId,
        generation: 3,
        headSeq: last.serverSeq,
        headStateHash: last.stateHash,
        items,
        nextSeq: items.at(-1)?.serverSeq ?? afterSeq,
        hasMore: false,
      }),
      { headers: { 'content-type': 'application/json' } },
    );
  });
  return fetcher;
}

function remoteEdit(doc: WorkspaceDoc, mutate: (server: Y.Doc) => void) {
  const server = new Y.Doc();
  Y.applyUpdate(server, Y.encodeStateAsUpdate(doc.ydoc));
  const bytes = captureUpdate(server, () => mutate(server));
  return { server, bytes };
}

function brokenBody(): Response {
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.error(new TypeError('network dropped'));
      },
    }),
  );
}

function backoffScheduler() {
  const queued: Array<() => void> = [];
  return {
    schedule: vi.fn((reconnect: () => void) => {
      queued.push(reconnect);
      return () => {
        const index = queued.indexOf(reconnect);
        if (index >= 0) queued.splice(index, 1);
      };
    }),
    pending: () => queued.length,
    fire: () => queued.splice(0).forEach((reconnect) => reconnect()),
  };
}

function pageCalls(fetcher: ReturnType<typeof replayServer>) {
  return fetcher.mock.calls.filter(([url]) => url.includes('afterSeq='));
}

describe('authenticated WorkspaceDoc realtime client', () => {
  it('aborts each disposed client readiness wait while an application upload stays pending', async () => {
    const signals: Array<AbortSignal | undefined> = [];
    const waitForPendingUpdates = vi.fn(
      (signal?: AbortSignal) =>
        new Promise<void>((_resolve, reject) => {
          signals.push(signal);
          signal?.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          });
        }),
    );
    for (let attempt = 0; attempt < 3; attempt++) {
      const doc = await openDoc(`dispose-${attempt}`);
      const socket = new FakeSocket();
      const client = createWorkspaceRealtimeClient({
        document: doc,
        endpoint: 'wss://server',
        webSocketProtocols: ['proof'],
        head: createWorkspaceHeadController(doc.id),
        webSocketFactory: () => socket,
        waitForPendingUpdates,
      });
      const started = client.start();
      socket.open();
      socket.message(accepted(doc));
      await started;
      await client.dispose();
      expect(signals[attempt]?.aborted).toBe(true);
    }
    expect(signals.filter((signal) => signal && !signal.aborted)).toHaveLength(
      0,
    );
  });

  it('opens the first socket on the access just read and re-reads it to reconnect', async () => {
    const doc = await openDoc();
    const sockets: FakeSocket[] = [];
    const refreshAccess = vi.fn(async () => undefined);
    const client = createWorkspaceRealtimeClient({
      document: doc,
      endpoint: 'wss://server',
      webSocketProtocols: ['proof'],
      head: createWorkspaceHeadController(doc.id),
      webSocketFactory: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
      refreshAccess,
      scheduleReconnect: () => () => undefined,
    });
    const started = client.start();
    expect(sockets).toHaveLength(1);
    expect(refreshAccess).not.toHaveBeenCalled();
    sockets[0]!.open();
    sockets[0]!.message(accepted(doc));
    await started;

    const reconnected = client.retryConnection().catch(() => undefined);
    expect(refreshAccess).toHaveBeenCalledWith('reconnect');
    await client.dispose();
    await reconnected;
  });

  it('accepts a bootstrap that carries no snapshot digest', async () => {
    // An accepted frame carries the missing diff, not a snapshot to verify;
    // servers no longer encode and hash the whole document to fill the field.
    const doc = await openDoc();
    const socket = new FakeSocket();
    const head = createWorkspaceHeadController(doc.id);
    const client = createWorkspaceRealtimeClient({
      document: doc,
      endpoint: 'wss://server',
      webSocketProtocols: ['proof'],
      head,
      webSocketFactory: () => socket,
    });
    const started = client.start();
    socket.open();
    socket.message(accepted(doc, { snapshotUpdateDigest: undefined }));
    await expect(started).resolves.toBeUndefined();
    expect(head.store.getSnapshot().serverSequence).toBe(5);
    await client.dispose();
  });

  it.each(['protected-root', 'too-large'] as const)(
    'stops sync as refused local changes, not access or a protocol fault, when the server rejects an update as %s',
    async (reason) => {
      const doc = await openDoc();
      const { client, socket, head } = await startConnected({ doc });
      doc.ydoc.getMap('meta').set('edit', true);
      const sent = socket.sent
        .map((value) => JSON.parse(value))
        .find((frame) => frame.kind === 'update');
      socket.message({
        kind: 'updateRejected',
        documentId: doc.id,
        generation: 3,
        updateId: sent.updateId,
        reason,
      });
      await vi.waitFor(() =>
        expect(head.store.getSnapshot()).toMatchObject({
          connectivity: 'failed',
          syncFailure: 'update-rejected',
        }),
      );
      expect(socket.closeCalls).toEqual([[1000, 'update rejected']]);
      await client.dispose();
    },
  );

  it('keeps a forbidden update an access answer rather than refused changes', async () => {
    const doc = await openDoc();
    const { client, socket, head } = await startConnected({ doc });
    doc.ydoc.getMap('meta').set('edit', true);
    const sent = socket.sent
      .map((value) => JSON.parse(value))
      .find((frame) => frame.kind === 'update');
    socket.message({
      kind: 'updateRejected',
      documentId: doc.id,
      generation: 3,
      updateId: sent.updateId,
      reason: 'forbidden',
    });
    await Promise.resolve();
    expect(head.store.getSnapshot().syncFailure).toBeNull();
    expect(head.store.getSnapshot().connectivity).not.toBe('failed');
    await client.dispose();
  });

  it('stops sync as refused local changes when the staged upload is rejected', async () => {
    const doc = await openDoc();
    const enqueueLargeUpdate = vi
      .fn()
      .mockRejectedValue(
        new DocumentUpdateRejectedError('server', 'UPDATE_REJECTED'),
      );
    const { client, head } = await startConnected({ doc, enqueueLargeUpdate });
    doc.ydoc.getMap('meta').set('large', new Uint8Array(1_500_001));
    await vi.waitFor(() =>
      expect(head.store.getSnapshot()).toMatchObject({
        connectivity: 'failed',
        syncFailure: 'update-rejected',
      }),
    );
    await client.dispose();
  });

  it('retries rejected staging with the same pending bytes and update ID', async () => {
    const doc = await openDoc();
    const enqueueLargeUpdate = vi
      .fn<NonNullable<WorkspaceRealtimeClientOptions['enqueueLargeUpdate']>>()
      .mockRejectedValueOnce(
        new Error('Local persistence temporarily unavailable'),
      );
    const { client, socket, head } = await startConnected({
      doc,
      enqueueLargeUpdate,
    });
    const bytes = captureUpdate(doc.ydoc, () =>
      doc.ydoc.getMap('meta').set('large', new Uint8Array(1_500_001)),
    );
    doc.ydoc.getMap('meta').set('small', true);
    await vi.waitFor(() =>
      expect(head.store.getSnapshot().connectivity).toBe('failed'),
    );
    enqueueLargeUpdate.mockResolvedValue({
      generation: 3,
      updateId: 'update-local-1',
      serverSeq: 6,
      stateHash: nextStateHash(digest('a'), bytes),
    });
    const reconnect = client.retryConnection();
    socket.open();
    socket.message(accepted(doc));
    await reconnect;
    await vi.waitFor(() => expect(enqueueLargeUpdate).toHaveBeenCalledTimes(2));
    const { bytes: initialBytes, ...initialMetadata } =
      enqueueLargeUpdate.mock.calls[0]![0];
    const { bytes: retriedBytes, ...retriedMetadata } =
      enqueueLargeUpdate.mock.calls[1]![0];
    expect(retriedMetadata).toStrictEqual(initialMetadata);
    expect(retriedBytes.constructor).toBe(initialBytes.constructor);
    expect(Buffer.compare(retriedBytes, initialBytes)).toBe(0);
    await vi.waitFor(() =>
      expect(
        socket.sent.map((value) => JSON.parse(value).updateId).filter(Boolean),
      ).toEqual(['update-local-2']),
    );
    await client.dispose();
  });

  it.each(['before-bootstrap', 'after-bootstrap'] as const)(
    'receives remote edits after remount and sends only fresh missing state when the existing upload completes %s',
    async (timing) => {
      const doc = await openDoc();
      const server = new Y.Doc();
      Y.applyUpdate(server, Y.encodeStateAsUpdate(doc.ydoc));
      const bytes = captureUpdate(doc.ydoc, () =>
        doc.ydoc.getMap('meta').set('large', new Uint8Array(1_500_001)),
      );
      let release!: () => void;
      const existingUpload = new Promise<void>((resolve) => {
        release = resolve;
      });
      const enqueueLargeUpdate = vi.fn();
      const sockets = [new FakeSocket(), new FakeSocket()];
      let socketIndex = 0;
      const head = createWorkspaceHeadController(doc.id);
      const client = createWorkspaceRealtimeClient({
        document: doc,
        endpoint: 'wss://server',
        webSocketProtocols: ['proof'],
        head,
        webSocketFactory: () => sockets[socketIndex++]!,
        enqueueLargeUpdate,
        waitForPendingUpdates: () => existingUpload,
      });
      const started = client.start();
      sockets[0]!.open();
      const frame = () =>
        accepted(doc, {
          stateVector: toBase64(Y.encodeStateVector(server)),
          sync: toBase64(
            Y.encodeStateAsUpdate(server, Y.encodeStateVector(doc.ydoc)),
          ),
        });
      if (timing === 'after-bootstrap') {
        sockets[0]!.message(frame());
        await started;
      }
      expect(enqueueLargeUpdate).not.toHaveBeenCalled();
      const remote = captureUpdate(server, () =>
        server.getMap('meta').set('remote', 'visible'),
      );
      const remoteHash = nextStateHash(digest('a'), remote);
      if (timing === 'after-bootstrap')
        sockets[0]!.message({
          kind: 'headAdvanced',
          documentId: doc.id,
          generation: 3,
          updateId: 'remote',
          serverSeq: 6,
          stateHash: remoteHash,
          update: toBase64(remote),
        });
      if (timing === 'after-bootstrap')
        expect(doc.ydoc.getMap('meta').get('remote')).toBe('visible');
      doc.ydoc.getMap('meta').set('later', 'small');
      expect(sockets[0]!.sent).toHaveLength(1);
      Y.applyUpdate(server, bytes);
      release();
      await vi.waitFor(() => expect(socketIndex).toBe(2));
      sockets[0]!.message(frame()); // A delayed superseded bootstrap cannot release writes.
      sockets[1]!.open();
      sockets[1]!.message({
        ...frame(),
        currentServerSeq: 7,
        stateHash: nextStateHash(remoteHash, bytes),
      });
      await started;
      await vi.waitFor(() => expect(sockets[1]!.sent).toHaveLength(2));
      const outgoing = JSON.parse(sockets[1]!.sent[1]!);
      expect(outgoing.kind).toBe('update');
      expect(outgoing.update.length).toBeLessThan(1000);
      Y.applyUpdate(
        server,
        new Uint8Array(Buffer.from(outgoing.update, 'base64')),
      );
      expect(server.getMap('meta').get('later')).toBe('small');
      expect(enqueueLargeUpdate).not.toHaveBeenCalled();
      await client.dispose();
      server.destroy();
    },
  );

  it.each([
    'op-log',
    'snapshot',
    'snapshot-required',
    'wrong-receipt',
  ] as const)(
    'recovers a lost WS ACK through %s without changing the update ID or rolling back the head',
    async (mode) => {
      const doc = await openDoc();
      const first = new FakeSocket();
      const second = new FakeSocket();
      const sockets = [first, second];
      const head = createWorkspaceHeadController(doc.id);
      let resolve!: (receipt: {
        generation: number;
        updateId: string;
        serverSeq: number;
        stateHash: string;
      }) => void;
      const enqueueLargeUpdate = vi.fn(
        () =>
          new Promise<{
            generation: number;
            updateId: string;
            serverSeq: number;
            stateHash: string;
          }>((done) => {
            resolve = done;
          }),
      );
      let ordinal = 0;
      const client = createWorkspaceRealtimeClient({
        document: doc,
        endpoint: 'wss://crystal.test/realtime/workspace',
        webSocketProtocols: ['proof'],
        head,
        webSocketFactory: () => sockets.shift()!,
        createUpdateId: () => `stable-${++ordinal}`,
        scheduleReconnect: () => () => undefined,
        enqueueLargeUpdate,
      });
      const started = client.start();
      first.open();
      first.message(accepted(doc));
      await started;
      const update = captureUpdate(doc.ydoc, () =>
        doc.ydoc.getMap('meta').set('lost-ack', true),
      );
      const stateHash = nextStateHash(digest('a'), update);
      expect(JSON.parse(first.sent[1]!).updateId).toBe('stable-1');
      expect(enqueueLargeUpdate).not.toHaveBeenCalled();
      if (mode === 'snapshot-required')
        first.message({
          kind: 'snapshotRequired',
          documentId: doc.id,
          generation: 3,
        });
      else first.serverClose();
      doc.ydoc.getMap('meta').set('later', true);
      const reconnect = client.retryConnection();
      second.open();
      const receipt = {
        generation: 3,
        updateId: 'stable-1',
        serverSeq: 6,
        stateHash,
      };
      if (mode === 'op-log')
        second.message({
          kind: 'missingUpdates',
          access: 'editor',
          documentId: doc.id,
          generation: 3,
          currentServerSeq: 6,
          stateHash,
          updates: [
            { documentId: doc.id, ...receipt, update: toBase64(update) },
          ],
        });
      else
        second.message(
          accepted(doc, { currentServerSeq: 7, stateHash: digest('b') }),
        );
      await reconnect;
      expect(JSON.parse(second.sent[1]!).updateId).toBe('stable-1');
      second.message({
        kind: 'updateAccepted',
        documentId: doc.id,
        ...receipt,
      });
      if (mode !== 'op-log') {
        expect(second.sent).toHaveLength(2);
        expect(enqueueLargeUpdate).toHaveBeenCalledWith({
          workspaceId: doc.id,
          generation: 3,
          updateId: 'stable-1',
          bytes: update,
        });
        resolve({
          ...receipt,
          stateHash: mode === 'wrong-receipt' ? digest('c') : stateHash,
        });
      }
      await vi.waitFor(() =>
        expect(head.store.getSnapshot().connectivity).toBe(
          mode === 'wrong-receipt' ? 'failed' : 'online',
        ),
      );
      if (mode === 'wrong-receipt') expect(second.sent).toHaveLength(2);
      else {
        await vi.waitFor(() => expect(second.sent).toHaveLength(3));
        expect(JSON.parse(second.sent[2]!).updateId).toBe('stable-2');
        expect(head.store.getSnapshot().serverSequence).toBe(
          mode === 'op-log' ? 6 : 7,
        );
      }
      if (mode === 'op-log') expect(enqueueLargeUpdate).not.toHaveBeenCalled();
      await client.dispose();
    },
  );

  it.each(['closed', 'snapshot-required'] as const)(
    'finishes an HTTP receipt after %s reconnect without starting another upload',
    async (mode) => {
      const doc = await openDoc();
      let resolve!: (receipt: {
        generation: number;
        updateId: string;
        serverSeq: number;
        stateHash: string;
      }) => void;
      const enqueueLargeUpdate = vi.fn(
        () =>
          new Promise<{
            generation: number;
            updateId: string;
            serverSeq: number;
            stateHash: string;
          }>((done) => {
            resolve = done;
          }),
      );
      const { client, socket, head } = await startConnected({
        doc,
        enqueueLargeUpdate,
      });
      const large = captureUpdate(doc.ydoc, () =>
        doc.ydoc.getMap('meta').set('large', new Uint8Array(1_500_001)),
      );
      doc.ydoc.getMap('meta').set('small', true);
      if (mode === 'closed') socket.serverClose();
      else
        socket.message({
          kind: 'snapshotRequired',
          documentId: doc.id,
          generation: 3,
        });
      const receipt = {
        generation: 3,
        updateId: 'update-local-1',
        serverSeq: 6,
        stateHash: nextStateHash(digest('a'), large),
      };
      resolve(receipt);
      await new Promise((done) => setTimeout(done, 0));
      const reconnect = client.retryConnection();
      socket.open();
      socket.message(
        accepted(doc, { currentServerSeq: 6, stateHash: receipt.stateHash }),
      );
      await reconnect;
      expect(enqueueLargeUpdate).toHaveBeenCalledTimes(1);
      expect(
        socket.sent.map((value) => JSON.parse(value).updateId).filter(Boolean),
      ).toEqual(['update-local-2']);
      expect(head.store.getSnapshot().serverSequence).toBe(6);
      await client.dispose();
    },
  );

  it('stages an over-frame update and holds later small edits while remote edits apply', async () => {
    const doc = await openDoc();
    let resolve!: (receipt: {
      generation: number;
      updateId: string;
      serverSeq: number;
      stateHash: string;
    }) => void;
    const enqueueLargeUpdate = vi.fn<
      NonNullable<WorkspaceRealtimeClientOptions['enqueueLargeUpdate']>
    >(
      () =>
        new Promise<{
          generation: number;
          updateId: string;
          serverSeq: number;
          stateHash: string;
        }>((done) => {
          resolve = done;
        }),
    );
    const { client, socket, head } = await startConnected({
      doc,
      enqueueLargeUpdate,
    });
    const server = new Y.Doc();
    Y.applyUpdate(server, Y.encodeStateAsUpdate(doc.ydoc));
    const large = captureUpdate(doc.ydoc, () =>
      doc.ydoc.getMap('meta').set('large', new Uint8Array(1_500_001)),
    );
    doc.ydoc.getMap('meta').set('small', 'later');
    expect(socket.sent.map((value) => JSON.parse(value).kind)).toEqual([
      'hello',
    ]);
    expect(enqueueLargeUpdate).toHaveBeenCalledTimes(1);
    const { bytes: stagedBytes, ...stagedMetadata } =
      enqueueLargeUpdate.mock.calls[0]![0];
    expect(stagedMetadata).toStrictEqual({
      workspaceId: doc.id,
      generation: 3,
      updateId: 'update-local-1',
    });
    expect(stagedBytes.constructor).toBe(large.constructor);
    expect(Buffer.compare(stagedBytes, large)).toBe(0);
    const remote = captureUpdate(server, () =>
      server.getMap('meta').set('remote', 'now'),
    );
    const remoteHash = nextStateHash(digest('a'), remote);
    socket.message({
      kind: 'headAdvanced',
      documentId: doc.id,
      generation: 3,
      updateId: 'remote-1',
      serverSeq: 6,
      stateHash: remoteHash,
      update: toBase64(remote),
    });
    expect(doc.ydoc.getMap('meta').get('remote')).toBe('now');
    resolve({
      generation: 3,
      updateId: 'update-local-1',
      serverSeq: 7,
      stateHash: nextStateHash(remoteHash, large),
    });
    await vi.waitFor(() => expect(socket.sent).toHaveLength(2));
    expect(JSON.parse(socket.sent[1]!).updateId).toBe('update-local-2');
    expect(head.store.getSnapshot().serverSequence).toBe(7);
    expect(enqueueLargeUpdate).toHaveBeenCalledTimes(1);
    server.destroy();
    await client.dispose();
  });
  it('resyncs a large remote edit from a bounded notification through a verified binary read', async () => {
    const doc = await openDoc();
    const server = await WorkspaceTesting.openFromUpdate(
      { workspaceId: doc.id },
      Y.encodeStateAsUpdate(doc.ydoc),
    );
    docs.push(server);
    const initialVector = Y.encodeStateVector(doc.ydoc);
    const sockets: FakeSocket[] = [];
    const head = createWorkspaceHeadController(doc.id);
    let complete!: (response: Response) => void;
    const fetcher = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          complete = resolve;
        }),
    );
    vi.stubGlobal('fetch', fetcher);
    const client = createWorkspaceRealtimeClient({
      document: doc,
      endpoint: 'wss://crystal.test/realtime/workspace',
      webSocketProtocols: ['crystal-workspace-v2', 'csrf-proof'],
      head,
      webSocketFactory: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
    });
    try {
      const started = client.start();
      sockets[0]!.open();
      sockets[0]!.message(accepted(doc));
      await started;
      server.ydoc
        .getMap('meta')
        .set('large-paste', 'x'.repeat(3 * 1024 * 1024));
      const bytes = Y.encodeStateAsUpdate(server.ydoc);
      const hash = `sha256:${sha256(bytes)}`;
      const vector = Y.encodeStateVector(server.ydoc);
      sockets[0]!.message({
        kind: 'snapshotRequired',
        documentId,
        generation: 3,
      });
      await vi.waitFor(() => expect(sockets).toHaveLength(2));
      sockets[1]!.open();
      expect(JSON.parse(sockets[1]!.sent[0]!)).toMatchObject({
        kind: 'hello',
        stateVector: toBase64(initialVector),
      });
      sockets[1]!.message({
        kind: 'snapshotPointer',
        documentId,
        access: 'viewer',
        generation: 3,
        currentServerSeq: 6,
        stateHash: digest('b'),
        snapshotUpdateDigest: hash,
        digest: hash,
        byteLength: bytes.length,
        stateVector: toBase64(vector),
        url: '/rpc/documents/document-1/snapshot',
      });
      const later = captureUpdate(server.ydoc, () =>
        server.ydoc.getMap('meta').set('after-paste', 'small edit'),
      );
      sockets[1]!.message({
        kind: 'headAdvanced',
        documentId,
        generation: 3,
        updateId: 'later-small',
        serverSeq: 7,
        stateHash: nextStateHash(digest('b'), later),
        update: toBase64(later),
      });
      expect(doc.ydoc.getMap('meta').get('large-paste')).toBeUndefined();
      complete(new Response(new Uint8Array(bytes)));
      await vi.waitFor(() =>
        expect(head.store.getSnapshot().serverSequence).toBe(7),
      );
      expect(doc.ydoc.getMap('meta').get('large-paste')).toHaveLength(
        3 * 1024 * 1024,
      );
      expect(doc.ydoc.getMap('meta').get('after-paste')).toBe('small edit');
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(fetcher).toHaveBeenCalledWith(
        expect.stringContaining('/rpc/documents/document-1/snapshot'),
        expect.objectContaining({ cache: 'no-store' }),
      );
    } finally {
      await client.dispose();
      vi.unstubAllGlobals();
    }
  });
  it.each([false, true])(
    'serializes live frames behind a binary read and ignores disposed reads: %s',
    async (disposeEarly) => {
      const doc = await openDoc();
      const server = await WorkspaceTesting.openFromUpdate(
        { workspaceId: doc.id },
        Y.encodeStateAsUpdate(doc.ydoc),
      );
      docs.push(server);
      server.ydoc.getMap('meta').set('downloaded', 'snapshot');
      const bytes = Y.encodeStateAsUpdate(server.ydoc);
      const vector = Y.encodeStateVector(server.ydoc);
      const hash = 'sha256:' + sha256(bytes);
      const update = captureUpdate(server.ydoc, () =>
        server.ydoc.getMap('meta').set('downloaded', 'live'),
      );
      let complete!: (response: Response) => void;
      vi.stubGlobal(
        'fetch',
        () =>
          new Promise<Response>((resolve) => {
            complete = resolve;
          }),
      );
      const socket = new FakeSocket();
      const head = createWorkspaceHeadController(doc.id);
      const client = createWorkspaceRealtimeClient({
        document: doc,
        endpoint: 'wss://crystal.test/realtime/workspace',
        webSocketProtocols: ['crystal-workspace-v2', 'proof'],
        head,
        webSocketFactory: () => socket,
      });
      try {
        const started = client.start().catch(() => undefined);
        socket.open();
        socket.message({
          kind: 'snapshotPointer',
          documentId,
          access: 'viewer',
          generation: 3,
          currentServerSeq: 5,
          stateHash: digest('a'),
          snapshotUpdateDigest: hash,
          stateVector: toBase64(vector),
          digest: hash,
          byteLength: bytes.byteLength,
          url: '/rpc/documents/document-1/snapshot',
        });
        socket.message({
          kind: 'headAdvanced',
          documentId,
          generation: 3,
          updateId: 'remote-after-pointer',
          serverSeq: 6,
          stateHash: nextStateHash(digest('a'), update),
          update: toBase64(update),
        });
        expect(head.store.getSnapshot().serverSequence).toBeNull();
        if (disposeEarly) await client.dispose();
        complete(new Response(new Uint8Array(bytes)));
        await started;
        if (disposeEarly) {
          await new Promise((resolve) => setTimeout(resolve, 0));
          expect(doc.ydoc.getMap('meta').get('downloaded')).toBeUndefined();
        } else {
          await vi.waitFor(() =>
            expect(head.store.getSnapshot().serverSequence).toBe(6),
          );
          expect(doc.ydoc.getMap('meta').get('downloaded')).toBe('live');
        }
      } finally {
        await client.dispose();
        vi.unstubAllGlobals();
      }
    },
  );
  it.each(['valid', 'digest', 'length', 'moved', 'revoked'] as const)(
    'verifies binary bootstrap: %s',
    async (mode) => {
      const doc = await openDoc();
      const server = await WorkspaceTesting.openFromUpdate(
        { workspaceId: doc.id },
        Y.encodeStateAsUpdate(doc.ydoc),
      );
      docs.push(server);
      server.ydoc.getMap('meta').set('downloaded', 'verified');
      const bytes = Y.encodeStateAsUpdate(server.ydoc);
      const hash = 'sha256:' + sha256(bytes);
      const sockets: FakeSocket[] = [];
      const head = createWorkspaceHeadController(doc.id);
      const revoked = vi.fn(async () => null);
      const fetcher = vi.fn(
        async () =>
          new Response(
            mode === 'moved' || mode === 'revoked'
              ? null
              : new Uint8Array(bytes),
            {
              status: mode === 'moved' ? 409 : mode === 'revoked' ? 401 : 200,
            },
          ),
      );
      vi.stubGlobal('fetch', fetcher);
      const client = createWorkspaceRealtimeClient({
        document: doc,
        endpoint: 'wss://crystal.test/realtime/workspace',
        webSocketProtocols: ['crystal-workspace-v2', 'csrf-proof'],
        head,
        webSocketFactory: () => {
          const socket = new FakeSocket();
          sockets.push(socket);
          return socket;
        },
        reauthorizeWebSocketProtocols: revoked,
      });
      try {
        const started = client.start();
        const outcome = started.catch((error: unknown) => error);
        sockets[0]!.open();
        sockets[0]!.message({
          kind: 'snapshotPointer',
          documentId,
          access: 'viewer',
          generation: 3,
          currentServerSeq: 5,
          stateHash: digest('a'),
          snapshotUpdateDigest: hash,
          stateVector: toBase64(Y.encodeStateVector(server.ydoc)),
          digest: mode === 'digest' ? digest('b') : hash,
          byteLength: bytes.byteLength + (mode === 'length' ? 1 : 0),
          url:
            '/rpc/documents/document-1/snapshot?generation=3&serverSeq=5&digest=' +
            encodeURIComponent(hash),
        });
        if (mode === 'moved') {
          await vi.waitFor(() => expect(sockets).toHaveLength(2));
          expect(head.store.getSnapshot().serverSequence).toBeNull();
          sockets[1]!.open();
          sockets[1]!.message(accepted(doc, { generation: 4 }));
          await outcome;
          expect(head.store.getSnapshot().generation).toBe(4);
        } else if (mode === 'valid') {
          await started;
          expect(doc.ydoc.getMap('meta').get('downloaded')).toBe('verified');
          expect(head.store.getSnapshot().serverSequence).toBe(5);
          expect(fetcher).toHaveBeenCalledWith(
            expect.stringContaining('https://crystal.test/rpc/documents/'),
            expect.objectContaining({ cache: 'no-store' }),
          );
        } else {
          const error = await outcome;
          expect(error).toBeInstanceOf(WorkspaceRealtimeProtocolError);
          if (mode !== 'revoked')
            expect(error).toHaveProperty(
              'message',
              'DOCUMENT_SNAPSHOT_DIGEST_MISMATCH',
            );
          expect(doc.ydoc.getMap('meta').get('downloaded')).toBeUndefined();
          if (mode === 'revoked')
            expect(revoked).toHaveBeenCalledExactlyOnceWith([
              'crystal-workspace-v2',
              'csrf-proof',
            ]);
        }
      } finally {
        await client.dispose();
        vi.unstubAllGlobals();
      }
    },
  );
  async function snapshotBootstrap(
    respond: (init?: RequestInit) => Promise<Response>,
  ) {
    const doc = await openDoc();
    const server = await WorkspaceTesting.openFromUpdate(
      { workspaceId: doc.id },
      Y.encodeStateAsUpdate(doc.ydoc),
    );
    docs.push(server);
    server.ydoc.getMap('meta').set('downloaded', 'verified');
    const bytes = Y.encodeStateAsUpdate(server.ydoc);
    const hash = 'sha256:' + sha256(bytes);
    const sockets: FakeSocket[] = [];
    const head = createWorkspaceHeadController(doc.id);
    const schedule = vi.fn(
      (_reconnect: () => void, _minDelayMs?: number) => () => undefined,
    );
    const fetcher = vi.fn((_url: string, init?: RequestInit) => respond(init));
    const client = createWorkspaceRealtimeClient({
      document: doc,
      endpoint: 'wss://crystal.test/realtime/workspace',
      webSocketProtocols: ['crystal-workspace-v2', 'csrf-proof'],
      head,
      fetch: fetcher as unknown as typeof fetch,
      reconnectBackoff: { schedule, reset: vi.fn() },
      webSocketFactory: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
    });
    const started = client.start().catch((error: unknown) => error);
    const openSnapshot = (socket: FakeSocket) => {
      socket.open();
      socket.message({
        kind: 'snapshotPointer',
        documentId,
        access: 'viewer',
        generation: 3,
        currentServerSeq: 5,
        stateHash: digest('a'),
        snapshotUpdateDigest: hash,
        stateVector: toBase64(Y.encodeStateVector(server.ydoc)),
        digest: hash,
        byteLength: bytes.byteLength,
        url: '/rpc/documents/document-1/snapshot',
      });
    };
    openSnapshot(sockets[0]!);
    return {
      client,
      doc,
      fetcher,
      head,
      openSnapshot,
      schedule,
      sockets,
      started,
    };
  }

  it('re-handshakes after each transient snapshot download failure', async () => {
    const attempts = [
      [
        'fetch TypeError',
        () => Promise.reject(new TypeError('Load failed')),
        0,
      ],
      [
        'HTTP 503',
        () =>
          Promise.resolve(
            new Response(null, {
              status: 503,
              headers: { 'retry-after': '1' },
            }),
          ),
        1000,
      ],
      [
        'HTTP 500',
        () => Promise.resolve(new Response(null, { status: 500 })),
        0,
      ],
      ['body TypeError', () => Promise.resolve(brokenBody()), 0],
      [
        'head moved',
        () => Promise.resolve(new Response(null, { status: 409 })),
        0,
      ],
    ] as const;
    let attempt = 0;
    const {
      client,
      doc,
      fetcher,
      head,
      openSnapshot,
      schedule,
      sockets,
      started,
    } = await snapshotBootstrap(() => attempts[attempt]![1]());
    try {
      for (const [index, [label, , delay]] of attempts.entries()) {
        await vi.waitFor(
          () => {
            expect(schedule, label).toHaveBeenCalledTimes(index + 1);
          },
          { interval: 1 },
        );
        expect(fetcher, label).toHaveBeenCalledTimes(index + 1);
        expect(head.store.getSnapshot(), label).toMatchObject({
          connectivity: 'offline',
          serverSequence: null,
        });
        expect(doc.ydoc.getMap('meta').get('downloaded')).toBeUndefined();
        expect(sockets, label).toHaveLength(index + 1);
        expect(sockets[index]!.closeCalls, label).toEqual([
          [1000, 'workspace snapshot retry'],
        ]);
        const [reconnect, minimumDelay] = schedule.mock.calls[index]!;
        expect(minimumDelay ?? 0, label).toBe(delay);

        attempt = index + 1;
        reconnect();
        expect(sockets, label).toHaveLength(index + 2);
        if (attempt < attempts.length) openSnapshot(sockets[attempt]!);
      }
      expect(await started).toHaveProperty('message', 'CONNECTION_CLOSED');
      const finalSocket = sockets.at(-1)!;
      finalSocket.open();
      finalSocket.message(accepted(doc));
      await vi.waitFor(
        () => {
          expect(head.store.getSnapshot().connectivity).toBe('online');
        },
        { interval: 1 },
      );
    } finally {
      await client.dispose();
    }
  });

  it('stops for document integrity when the snapshot read reports it', async () => {
    const { client, head, schedule, sockets, started } =
      await snapshotBootstrap(() =>
        Promise.resolve(
          new Response(JSON.stringify({ error: 'DOCUMENT_UPDATE_INTEGRITY' }), {
            status: 500,
          }),
        ),
      );
    expect(await started).toHaveProperty(
      'message',
      'DOCUMENT_INTEGRITY_FAILED',
    );
    expect(head.store.getSnapshot()).toMatchObject({
      connectivity: 'failed',
      syncFailure: 'document-integrity',
    });
    expect(schedule).not.toHaveBeenCalled();
    expect(sockets).toHaveLength(1);
    await client.dispose();
  });

  it.each(['kicked', 'disposed'] as const)(
    'ignores a snapshot 500 whose body is read after the socket ended: %s',
    async (ending) => {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const { client, head, schedule, sockets, started } =
        await snapshotBootstrap(
          async () =>
            ({
              ok: false,
              status: 500,
              headers: new Headers(),
              json: async () => {
                await gate;
                throw new DOMException('aborted', 'AbortError');
              },
            }) as unknown as Response,
        );
      await Promise.resolve();
      await Promise.resolve();
      if (ending === 'kicked')
        sockets[0]!.message({
          kind: 'kicked',
          documentId,
          generation: 3,
          reason: 'forbidden',
        });
      else await client.dispose();
      release();
      await started;
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(head.store.getSnapshot().connectivity).toBe(
        ending === 'kicked' ? 'revoked' : 'offline',
      );
      expect(schedule).not.toHaveBeenCalled();
      expect(sockets).toHaveLength(1);
      await client.dispose();
    },
  );

  it('fails closed on a snapshot download that fails deterministically', async () => {
    const { client, head, schedule, started } = await snapshotBootstrap(() =>
      Promise.resolve(new Response(null, { status: 404 })),
    );
    expect(await started).toHaveProperty(
      'message',
      'DOCUMENT_SNAPSHOT_DOWNLOAD_FAILED',
    );
    expect(head.store.getSnapshot().connectivity).toBe('failed');
    expect(schedule).not.toHaveBeenCalled();
    await client.dispose();
  });

  it.each(['kicked', 'rejected'] as const)(
    'stops for document integrity when a %s frame queued behind a snapshot download is followed by close 1011',
    async (kind) => {
      const { client, head, schedule, sockets, started } =
        await snapshotBootstrap(() => new Promise<Response>(() => undefined));
      sockets[0]!.message(
        kind === 'kicked'
          ? {
              kind,
              documentId,
              generation: 3,
              reason: 'document-integrity',
            }
          : { kind, reason: 'document-integrity' },
      );
      sockets[0]!.serverClose(1011, 'document integrity');
      await Promise.resolve();
      expect(head.store.getSnapshot()).toMatchObject({
        connectivity: 'failed',
        syncFailure: 'document-integrity',
      });
      expect(schedule).not.toHaveBeenCalled();
      expect(await started).toHaveProperty(
        'message',
        'DOCUMENT_INTEGRITY_FAILED',
      );
      await client.dispose();
    },
  );

  it('aborts an in-flight snapshot download when the socket drops', async () => {
    let signal: AbortSignal | undefined;
    const { client, sockets, started } = await snapshotBootstrap((init) => {
      signal = init?.signal ?? undefined;
      return new Promise<Response>(() => undefined);
    });
    await vi.waitFor(() => expect(signal).toBeDefined());
    expect(signal!.aborted).toBe(false);
    sockets[0]!.serverClose();
    expect(signal!.aborted).toBe(true);
    await started;
    await client.dispose();
  });

  it('keeps the recorded 76px LIVE label unchanged while sending real user edits, then resumes its 75px intrinsic layout', async () => {
    const doc = await openDoc();
    const connected = await startConnected({ doc });
    const serverDoc = await WorkspaceTesting.openFromUpdate(
      { workspaceId: doc.id },
      Y.encodeStateAsUpdate(doc.ydoc),
    );
    docs.push(serverDoc);
    const graph = doc.getPages()[0]!.sceneGraph;
    const serverGraph = serverDoc.getPages()[0]!.sceneGraph;
    const node = createNode('text', {
      transform: { x: 8, y: 8, width: 76, height: 24, rotation: 0 },
    });
    node.id = 'more-info-label';
    node.name = 'More Info Label';
    Object.assign(node.components.text!, {
      autoResize: 'auto-both',
      verticalAlign: 'top',
      textTruncation: 'none',
      maxLines: null,
    });
    serverGraph.addNode(node);
    const text = serverGraph.getNode(node.id)!.components.text!;
    const marks = [
      textSchema.marks.fontFamily!.create({ value: 'Inter' }),
      textSchema.marks.fontSize!.create({ value: 16 }),
      textSchema.marks.fontWeight!.create({ value: 700 }),
      textSchema.marks.lineHeight!.create({ value: { unit: 'px', value: 24 } }),
    ];
    prosemirrorJSONToYXmlFragment(
      textSchema,
      textSchema.nodes
        .doc!.create(null, [
          textSchema.nodes.paragraph!.create(null, [
            textSchema.text('More Info', marks),
          ]),
        ])
        .toJSON(),
      text.doc,
    );
    const checkpointUpdate = Y.encodeStateAsUpdate(
      serverDoc.ydoc,
      Y.encodeStateVector(doc.ydoc),
    );
    const checkpointStateHash = nextStateHash(digest('a'), checkpointUpdate);
    connected.socket.message({
      kind: 'headAdvanced',
      documentId: doc.id,
      generation: 3,
      updateId: 'checkpoint-4',
      serverSeq: 6,
      update: toBase64(checkpointUpdate),
      stateHash: checkpointStateHash,
    });
    const detachGraph = attachSceneGraph(graph);
    setCurrentDoc(doc);
    const resync = vi.fn();
    publishCurrentCanvasEngine({
      id: 'geometry-test',
      resync,
      beginReset: async () => {},
      endReset() {},
      settleApplied: async () => true,
    });
    const release = suspendAutomaticGeometry(doc.id);
    const state = createStateProvider();
    const system = new SceneGeometrySystem(
      new SceneGeometryProjection({
        textLayoutMetrics: {
          // Canonical sizing seam; deterministic metrics independent of installed fonts.
          internFont: () => 0,
          measureText: (request) => ({
            revision: request.revision,
            logicalSize: { width: 74.5, height: 24 },
            firstLine: { blockSize: 24, baselineFromTop: 19.2 },
          }),
        },
        environment: {
          // Reproduce the client's subpixel font measurement independently of installed fonts.
          createMeasureContext: () => ({
            font: '',
            measureText: (value) => ({ width: (value.length * 74.5) / 9 }),
          }),
          resolveFontCoverageFallback: (runs) => runs,
          segmentGraphemes: (value) => [...value].map((_, index) => index),
          resolveAutoLayoutBaseline: () => null,
          compareCodeUnits: (left, right) =>
            left < right ? -1 : left > right ? 1 : 0,
          createStages: createDefaultGeometryStages,
        },
      }),
    );
    const localScene = new LocalScene(graph);
    system.init({ state, localScene } as never);
    const updates = () =>
      connected.socket.sent
        .map((frame) => JSON.parse(frame))
        .filter((frame) => frame.kind === 'update');
    try {
      system.update();
      expect(graph.getNode(node.id)!.components.transform.width).toBe(76);
      expect(updates()).toHaveLength(0);
      await state.commit('Move label', (scene) =>
        scene.updateComponent(node.id, 'transform', { x: 9 }),
      );
      expect(updates()).toHaveLength(1);
      const userUpdate = updates()[0]!;
      connected.socket.message({
        kind: 'updateAccepted',
        documentId: doc.id,
        generation: 3,
        updateId: userUpdate.updateId,
        serverSeq: 7,
        stateHash: nextStateHash(
          checkpointStateHash,
          Buffer.from(userUpdate.update, 'base64'),
        ),
      });
      system.update();
      const version = graph.getVersion();
      release();
      expect(resync).toHaveBeenCalledOnce();
      expect(graph.getVersion()).toBe(version);
      system.update();
      expect(graph.getVersion()).toBe(version);
      expect(graph.getNode(node.id)!.components.transform).toMatchObject({
        x: 9,
        y: 8,
        width: 76,
        height: 24,
      });
      expect(
        localScene.getEffectiveNode(node.id)!.components.transform,
      ).toMatchObject({
        x: 9,
        y: 8,
        width: 75,
        height: 24,
      });
      expect(updates()).toHaveLength(1);
      expect(updates()[0]).toEqual(userUpdate);
    } finally {
      release();
      system.destroy();
      publishCurrentCanvasEngine(null);
      setCurrentDoc(null);
      detachGraph();
      await connected.client.dispose();
    }
  });

  it.each(['-ZEfkB9WDWEkbp1ijI0TV', '_workspace-with-url-safe-id'])(
    'connects a generated workspace identifier %s',
    async (id) => {
      const doc = await openDoc(id);
      const { client, head } = await startConnected({ doc });
      expect(head.store.getSnapshot()).toMatchObject({
        documentId: id,
        connectivity: 'online',
        serverSequence: 5,
      });
      await client.dispose();
    },
  );

  it.each(['headAdvanced', 'missingUpdates'] as const)(
    'applies a font-bearing canonical commit above 2 MB via %s',
    async (kind) => {
      const doc = await openDoc();
      const server = new Y.Doc();
      Y.applyUpdate(server, Y.encodeStateAsUpdate(doc.ydoc));
      const bytes = new Uint8Array(3 * 1024 * 1024).fill(42);
      const update = captureUpdate(server, () => {
        server.getMap('fontBodies').set('font-payload', bytes);
      });
      const rows = replayRows([{ bytes: update, inline: false }]);
      const { client, head, socket } = await startConnected({
        doc,
        fetch: replayServer(rows) as unknown as typeof fetch,
      });
      const stateHash = nextStateHash(digest('a'), update);
      const authoritativeUpdate = {
        documentId,
        generation: 3,
        updateId: 'font-bearing-commit',
        update: toBase64(update),
        serverSeq: 6,
        stateHash,
      };

      socket.message(
        kind === 'headAdvanced'
          ? { kind, documentId, generation: 3, serverSeq: 6, stateHash }
          : {
              kind,
              documentId,
              access: 'editor',
              generation: 3,
              currentServerSeq: 6,
              stateHash,
              updates: [authoritativeUpdate],
            },
      );

      await vi.waitFor(() =>
        expect(head.store.getSnapshot().serverSequence).toBe(6),
      );
      expect(head.store.getSnapshot()).toMatchObject({
        connectivity: 'online',
        serverSequence: 6,
        stateHash,
      });
      const applied = doc.ydoc.getMap('fontBodies').get('font-payload');
      expect(applied instanceof Uint8Array && sha256(applied)).toBe(
        sha256(bytes),
      );
      expect(socket.closeCalls).toEqual([]);
      await client.dispose();
      server.destroy();
    },
  );

  it.each(['accepted', 'needsFullSnapshot'] as const)(
    'bootstraps a font-bearing document above 2 MB via %s',
    async (kind) => {
      const doc = await openDoc();
      const server = new Y.Doc();
      Y.applyUpdate(server, Y.encodeStateAsUpdate(doc.ydoc));
      const bytes = new Uint8Array(3 * 1024 * 1024).fill(42);
      server.getMap('fontBodies').set('font-payload', bytes);
      const snapshot = Y.encodeStateAsUpdate(server);
      const socket = new FakeSocket();
      const head = createWorkspaceHeadController(doc.id);
      const client = createWorkspaceRealtimeClient({
        document: doc,
        endpoint: 'wss://crystal.test/realtime/workspace',
        webSocketProtocols: ['crystal-workspace-v2', 'csrf-proof'],
        head,
        webSocketFactory: () => socket,
      });
      const started = client.start();
      socket.open();
      socket.message({
        kind,
        documentId,
        generation: 3,
        currentServerSeq: 6,
        stateHash: digest('a'),
        snapshotUpdateDigest: `sha256:${sha256(snapshot)}`,
        stateVector: toBase64(Y.encodeStateVector(server)),
        ...(kind === 'accepted'
          ? { access: 'editor', sync: toBase64(snapshot) }
          : { snapshot: toBase64(snapshot) }),
      });

      await expect(started).resolves.toBeUndefined();
      expect(head.store.getSnapshot()).toMatchObject({
        connectivity: 'online',
        serverSequence: 6,
      });
      const applied = doc.ydoc.getMap('fontBodies').get('font-payload');
      expect(applied instanceof Uint8Array && sha256(applied)).toBe(
        sha256(bytes),
      );
      await client.dispose();
      server.destroy();
    },
  );

  it('keeps the smaller decoded state-vector limit when document payloads are large', async () => {
    const doc = await openDoc();
    const socket = new FakeSocket();
    const head = createWorkspaceHeadController(doc.id);
    const client = createWorkspaceRealtimeClient({
      document: doc,
      endpoint: 'wss://crystal.test/realtime/workspace',
      webSocketProtocols: ['crystal-workspace-v2', 'csrf-proof'],
      head,
      webSocketFactory: () => socket,
    });
    const started = client.start();
    socket.open();
    socket.message(
      accepted(doc, {
        // This extra byte fits the base64 character budget through padding, so
        // the decoded byte bound must still reject it.
        stateVector: toBase64(new Uint8Array(2_000_001)),
      }),
    );

    await expect(started).rejects.toThrow('BINARY_UPDATE_TOO_LARGE');
    expect(head.store.getSnapshot().connectivity).toBe('failed');
    await client.dispose();
  });

  it('reconnects a socket rejected for an old credential without revoking the refreshed session', async () => {
    const doc = await openDoc();
    let proof = 'initial';
    const sockets: FakeSocket[] = [];
    // The session's own rule, stood in for: a rotated credential answers with the current one.
    const reauthorize = vi.fn(
      async (rejected: readonly [string, ...string[]]) =>
        rejected[1] === proof
          ? null
          : (['crystal-workspace-v2', proof] as const),
    );
    const head = createWorkspaceHeadController(doc.id);
    const factory = vi.fn(() => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    });
    const client = createWorkspaceRealtimeClient({
      document: doc,
      endpoint: 'wss://crystal.test/realtime/workspace',
      webSocketProtocols: async () => ['crystal-workspace-v2', proof],
      webSocketFactory: factory,
      head,
      reauthorizeWebSocketProtocols: reauthorize,
    });
    const started = client.start();
    await Promise.resolve();
    sockets[0]!.open();
    sockets[0]!.message(accepted(doc));
    await started;
    proof = 'rotated';
    sockets[0]!.serverClose(4401);
    await vi.waitFor(() => expect(factory).toHaveBeenCalledTimes(2));
    expect(factory).toHaveBeenLastCalledWith(
      'wss://crystal.test/realtime/workspace',
      ['crystal-workspace-v2', 'rotated'],
    );
    expect(reauthorize).toHaveBeenLastCalledWith([
      'crystal-workspace-v2',
      'initial',
    ]);
    sockets[1]!.open();
    sockets[1]!.message(accepted(doc));
    sockets[1]!.serverClose(4401);
    await vi.waitFor(() =>
      expect(head.store.getSnapshot().connectivity).toBe('revoked'),
    );
    expect(reauthorize).toHaveBeenCalledTimes(2);
    expect(factory).toHaveBeenCalledTimes(2);
    await client.dispose();
  });

  it('retries temporarily unavailable reauthorization without losing pending edits', async () => {
    const doc = await openDoc();
    const reconnect = backoffScheduler();
    const sockets: FakeSocket[] = [];
    let proof = 'initial';
    const factory = vi.fn(() => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    });
    const reauthorize = vi.fn(async () => {
      throw new TypeError('session refresh unavailable');
    });
    const head = createWorkspaceHeadController(doc.id);
    const client = createWorkspaceRealtimeClient({
      document: doc,
      endpoint: 'wss://crystal.test/realtime/workspace',
      webSocketProtocols: async () => ['crystal-workspace-v2', proof],
      webSocketFactory: factory,
      head,
      scheduleReconnect: reconnect.schedule,
      reauthorizeWebSocketProtocols: reauthorize,
    });
    try {
      const started = client.start();
      await vi.waitFor(() => expect(sockets).toHaveLength(1));
      sockets[0]!.open();
      sockets[0]!.message(accepted(doc));
      await started;
      doc.ydoc.transact(
        () => doc.ydoc.getMap('meta').set('local', 'edit'),
        doc,
      );
      const pending = JSON.parse(sockets[0]!.sent[1]!);
      expect(pending).toMatchObject({ kind: 'update' });

      sockets[0]!.serverClose(4401, 'credential expired');
      await vi.waitFor(() => expect(reconnect.pending()).toBe(1));
      expect(head.store.getSnapshot()).toMatchObject({
        connectivity: 'reconnecting',
        syncFailure: null,
      });
      expect(reauthorize).toHaveBeenCalledExactlyOnceWith([
        'crystal-workspace-v2',
        'initial',
      ]);
      expect(sockets).toHaveLength(1);
      expect(doc.ydoc.getMap('meta').get('local')).toBe('edit');

      proof = 'refreshed';
      reconnect.fire();
      await vi.waitFor(() => expect(sockets).toHaveLength(2));
      expect(factory).toHaveBeenLastCalledWith(
        'wss://crystal.test/realtime/workspace',
        ['crystal-workspace-v2', 'refreshed'],
      );
      sockets[1]!.open();
      sockets[1]!.message(accepted(doc));
      await vi.waitFor(() => expect(sockets[1]!.sent).toHaveLength(2));
      expect(JSON.parse(sockets[1]!.sent[1]!)).toEqual(pending);
      expect(head.store.getSnapshot().connectivity).toBe('online');
      expect(reconnect.pending()).toBe(0);
    } finally {
      await client.dispose();
    }
  });

  it.each([
    ['disposed', 'resolved'],
    ['disposed', 'rejected'],
    ['superseded', 'resolved'],
    ['superseded', 'rejected'],
  ] as const)(
    'ignores late reauthorization when %s and the lookup %s',
    async (ending, completion) => {
      const doc = await openDoc();
      const reconnect = backoffScheduler();
      let resolve!: (protocols: readonly [string, ...string[]]) => void;
      let reject!: (error: Error) => void;
      const reauthorization = new Promise<readonly [string, ...string[]]>(
        (done, fail) => {
          resolve = done;
          reject = fail;
        },
      );
      const { client, socket, head, factory } = await startConnected({
        doc,
        scheduleReconnect: reconnect.schedule,
        reauthorizeWebSocketProtocols: () => reauthorization,
      });
      try {
        socket.serverClose(4401);
        if (ending === 'disposed') {
          await client.dispose();
        } else {
          const nextSocket = new FakeSocket();
          factory.mockImplementationOnce(() => nextSocket);
          const retried = client.retryConnection();
          nextSocket.open();
          nextSocket.message(accepted(doc));
          await retried;
        }

        if (completion === 'resolved')
          resolve(['crystal-workspace-v2', 'late-proof']);
        else reject(new TypeError('late session refresh failure'));
        await reauthorization.catch(() => undefined);

        expect(reconnect.pending()).toBe(0);
        expect(reconnect.schedule).not.toHaveBeenCalled();
        expect(factory).toHaveBeenCalledTimes(ending === 'disposed' ? 1 : 2);
        expect(head.store.getSnapshot().connectivity).toBe(
          ending === 'disposed' ? 'offline' : 'online',
        );
      } finally {
        await client.dispose();
      }
    },
  );

  it('waits for session readiness and resolves fresh protocols on every reconnect', async () => {
    const doc = await openDoc();
    const sockets: FakeSocket[] = [];
    const onRoomAccess = vi.fn();
    const refreshAccess = vi.fn(async (): Promise<void> => {});
    let release!: (protocols: readonly [string, string]) => void;
    const protocols = vi.fn(
      () =>
        new Promise<readonly [string, string]>((resolve) => {
          release = resolve;
        }),
    );
    const factory = vi.fn(() => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    });
    const client = createWorkspaceRealtimeClient({
      document: doc,
      endpoint: 'wss://crystal.test/realtime/workspace',
      webSocketProtocols: protocols,
      onRoomAccess,
      refreshAccess,
      webSocketFactory: factory,
      head: createWorkspaceHeadController(doc.id),
    });
    for (const proof of ['initial', 'rotated']) {
      const pending = client.retryConnection();
      const before = sockets.length;
      expect(protocols).toHaveBeenCalledTimes(before + 1);
      release(['crystal-workspace-v2', proof]);
      await vi.waitFor(() => expect(factory).toHaveBeenCalledTimes(before + 1));
      expect(factory).toHaveBeenLastCalledWith(
        'wss://crystal.test/realtime/workspace',
        ['crystal-workspace-v2', proof],
      );
      const socket = sockets[before]!;
      socket.open();
      socket.message(accepted(doc));
      await pending;
    }
    const pendingRetries: Promise<void>[] = [];
    try {
      onRoomAccess.mockClear();
      let releaseOldAccess!: () => void;
      refreshAccess.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            releaseOldAccess = resolve;
          }),
      );
      sockets[1]!.message({
        kind: 'permissionChanged',
        documentId: doc.id,
        generation: 3,
        access: 'editor',
      });
      expect(refreshAccess).toHaveBeenLastCalledWith({
        kind: 'room-permission',
        access: 'editor',
      });
      expect(releaseOldAccess).toBeTypeOf('function');
      const superseded = client.retryConnection({ refreshAdmission: true });
      pendingRetries.push(superseded);
      release(['crystal-workspace-v2', 'superseded']);
      await vi.waitFor(() => expect(sockets).toHaveLength(3));
      const newest = client.retryConnection({ refreshAdmission: true });
      pendingRetries.push(newest);
      expect(protocols).toHaveBeenCalledTimes(4);
      release(['crystal-workspace-v2', 'current']);
      await vi.waitFor(() => expect(sockets).toHaveLength(4));
      expect(refreshAccess).toHaveBeenCalledTimes(4);
      releaseOldAccess();
      await Promise.resolve();
      // Neither a suspended permission refresh nor a superseded hello is a grant.
      sockets[2]!.open();
      sockets[2]!.message(accepted(doc));
      expect(onRoomAccess).not.toHaveBeenCalled();
      sockets[3]!.open();
      sockets[3]!.message(accepted(doc, { access: 'viewer' }));
      await Promise.all([superseded, newest]);
      expect(onRoomAccess).toHaveBeenCalledExactlyOnceWith('viewer');
    } finally {
      await client.dispose();
      await Promise.allSettled(pendingRetries);
    }
  });

  it('does not open a socket if disposed while waiting for session readiness', async () => {
    const doc = await openDoc();
    let release!: (protocols: readonly [string, string]) => void;
    const factory = vi.fn(() => new FakeSocket());
    const client = createWorkspaceRealtimeClient({
      document: doc,
      endpoint: 'wss://crystal.test/realtime/workspace',
      webSocketProtocols: () =>
        new Promise((resolve) => {
          release = resolve;
        }),
      webSocketFactory: factory,
      head: createWorkspaceHeadController(doc.id),
    });
    const pending = expect(client.start()).rejects.toThrow(
      'REALTIME_CLIENT_DISPOSED',
    );
    await client.dispose();
    release(['crystal-workspace-v2', 'late-proof']);
    await pending;
    expect(factory).not.toHaveBeenCalled();
  });

  it.each([
    ['a kick', 'kicked', 'unauthenticated', 'session-ended'],
    ['a kick', 'kicked', 'forbidden', null],
    ['a rejection', 'rejected', 'unauthenticated', 'session-ended'],
    ['a rejection', 'rejected', 'forbidden', null],
    ['close 4401', 4401, null, 'session-ended'],
    ['close 4403', 4403, null, null],
  ] as const)(
    'names an ended session only for an unauthenticated revocation: %s (%s)',
    async (_label, signal, reason, expected) => {
      const doc = await openDoc();
      const reauthorizeWebSocketProtocols = vi.fn(async () => null);
      const { client, head, socket } = await startConnected({
        doc,
        reauthorizeWebSocketProtocols:
          typeof signal === 'number'
            ? reauthorizeWebSocketProtocols
            : undefined,
      });
      if (typeof signal === 'number') socket.serverClose(signal);
      else
        socket.message(
          signal === 'kicked'
            ? { kind: signal, documentId, generation: 3, reason }
            : { kind: signal, reason },
        );
      if (signal === 4401) {
        expect(reauthorizeWebSocketProtocols).toHaveBeenCalledExactlyOnceWith([
          'crystal-workspace-v2',
          'csrf-proof',
        ]);
        await vi.waitFor(() =>
          expect(head.store.getSnapshot().connectivity).toBe('revoked'),
        );
      } else {
        expect(reauthorizeWebSocketProtocols).not.toHaveBeenCalled();
      }
      expect(head.store.getSnapshot()).toMatchObject({
        connectivity: 'revoked',
        syncFailure: expected,
      });
      await client.dispose();
    },
  );

  it('authenticates with cookie-bearing WebSocket protocols and never derives authority from IDB', async () => {
    const doc = await openDoc();
    const socket = new FakeSocket();
    const head = createWorkspaceHeadController(documentId);
    const factory = vi.fn(() => socket);
    const client = createWorkspaceRealtimeClient({
      document: doc,
      endpoint: 'wss://crystal.test/realtime/workspace',
      webSocketProtocols: ['crystal-workspace-v2', 'csrf-proof'],
      head,
      webSocketFactory: factory,
      scheduleReconnect: () => () => undefined,
    });

    const started = client.start();
    expect(head.store.getSnapshot().serverSequence).toBeNull();
    expect(factory).toHaveBeenCalledWith(
      'wss://crystal.test/realtime/workspace',
      ['crystal-workspace-v2', 'csrf-proof'],
    );
    socket.open();
    // A first connection has no head to claim.
    expect(JSON.parse(socket.sent[0]!)).toEqual({
      kind: 'hello',
      documentId,
      roomId: documentId,
      stateVector: toBase64(Y.encodeStateVector(doc.ydoc)),
      cursor: null,
    });
    socket.message(accepted(doc));

    await expect(started).resolves.toBeUndefined();
    expect(head.store.getSnapshot()).toMatchObject({
      documentId,
      generation: 3,
      serverSequence: 5,
      stateHash: digest('a'),
      connectivity: 'online',
    });
    await client.dispose();
  });

  it('keeps authority unavailable when bootstrap sync does not cover the declared server state vector', async () => {
    const doc = await openDoc();
    const server = new Y.Doc();
    Y.applyUpdate(server, Y.encodeStateAsUpdate(doc.ydoc));
    const partialSync = captureUpdate(server, () => {
      server.getMap('meta').set('partial-server-bootstrap', true);
    });
    server.getMap('meta').set('server-only-bootstrap', true);
    const socket = new FakeSocket();
    const head = createWorkspaceHeadController(documentId);
    const client = createWorkspaceRealtimeClient({
      document: doc,
      endpoint: 'wss://crystal.test/realtime/workspace',
      webSocketProtocols: ['crystal-workspace-v2', 'csrf-proof'],
      head,
      webSocketFactory: () => socket,
      scheduleReconnect: () => () => undefined,
    });
    const started = client.start();
    socket.open();
    socket.message(
      accepted(doc, {
        stateVector: toBase64(Y.encodeStateVector(server)),
        snapshotUpdateDigest: `sha256:${sha256(Y.encodeStateAsUpdate(server))}`,
        sync: toBase64(partialSync),
      }),
    );

    await expect(started).rejects.toMatchObject({
      message: 'SERVER_STATE_VECTOR_NOT_APPLIED',
    });
    expect(doc.ydoc.getMap('meta').has('partial-server-bootstrap')).toBe(false);
    expect(doc.ydoc.getMap('meta').has('server-only-bootstrap')).toBe(false);
    expect(head.store.getSnapshot()).toMatchObject({
      serverSequence: null,
      stateHash: null,
      connectivity: 'failed',
    });
    await client.dispose();
    server.destroy();
  });

  it('uploads a permitted edit that existed in the IndexedDB cache before the realtime client attached', async () => {
    const doc = await openDoc();
    doc.ydoc.getMap('meta').set('cached-offline-edit', 'preserve-me');
    const server = new Y.Doc();
    const socket = new FakeSocket();
    const head = createWorkspaceHeadController(documentId);
    const client = createWorkspaceRealtimeClient({
      document: doc,
      endpoint: 'wss://crystal.test/realtime/workspace',
      webSocketProtocols: ['crystal-workspace-v2', 'csrf-proof'],
      head,
      webSocketFactory: () => socket,
      createUpdateId: vi.fn(() => 'cached-offline-update'),
      scheduleReconnect: () => () => undefined,
    });
    const started = client.start();
    socket.open();
    const serverSnapshot = Y.encodeStateAsUpdate(server);
    socket.message(
      accepted(doc, {
        stateVector: toBase64(Y.encodeStateVector(server)),
        snapshotUpdateDigest: `sha256:${sha256(serverSnapshot)}`,
        sync: toBase64(serverSnapshot),
      }),
    );
    await started;

    const updateFrame = socket.sent
      .map((frame) => JSON.parse(frame))
      .find((frame) => frame.kind === 'update');
    expect(updateFrame).toMatchObject({
      documentId,
      generation: 3,
      updateId: 'cached-offline-update',
    });
    Y.applyUpdate(
      server,
      Uint8Array.from(Buffer.from(updateFrame.update, 'base64')),
    );
    expect(server.getMap('meta').get('cached-offline-edit')).toBe(
      'preserve-me',
    );
    await client.dispose();
    server.destroy();
  });

  it('removes listeners from superseded and disposed sockets', async () => {
    const doc = await openDoc();
    const first = new FakeSocket();
    const second = new FakeSocket();
    const sockets = [first, second];
    const head = createWorkspaceHeadController(documentId);
    const client = createWorkspaceRealtimeClient({
      document: doc,
      endpoint: 'wss://crystal.test/realtime/workspace',
      webSocketProtocols: ['crystal-workspace-v2', 'csrf-proof'],
      head,
      webSocketFactory: () => sockets.shift()!,
      scheduleReconnect: () => () => undefined,
    });
    const started = client.start();
    first.open();
    first.message(accepted(doc));
    await started;
    expect(first.listenerCount('message')).toBe(1);

    const reconnected = client.retryConnection();
    expect(first.listenerCount('open')).toBe(0);
    expect(first.listenerCount('message')).toBe(0);
    expect(first.listenerCount('close')).toBe(0);
    second.open();
    second.message(accepted(doc));
    await reconnected;

    await client.dispose();
    expect(second.listenerCount('open')).toBe(0);
    expect(second.listenerCount('message')).toBe(0);
    expect(second.listenerCount('close')).toBe(0);
  });

  it('rejects bootstrap and live frames missing document/generation/update identity fences', async () => {
    const doc = await openDoc();
    const socket = new FakeSocket();
    const head = createWorkspaceHeadController(documentId);
    const client = createWorkspaceRealtimeClient({
      document: doc,
      endpoint: 'wss://crystal.test/realtime/workspace',
      webSocketProtocols: ['crystal-workspace-v2', 'csrf-proof'],
      head,
      webSocketFactory: () => socket,
      scheduleReconnect: () => () => undefined,
    });
    const started = client.start();
    socket.open();
    const missingDocument = accepted(doc);
    delete missingDocument.documentId;
    socket.message(missingDocument);

    await expect(started).rejects.toBeInstanceOf(
      WorkspaceRealtimeProtocolError,
    );
    expect(head.store.getSnapshot()).toMatchObject({
      serverSequence: null,
      connectivity: 'failed',
    });

    const secondDoc = await openDoc();
    const connected = await startConnected({ doc: secondDoc });
    connected.socket.message({
      kind: 'headAdvanced',
      documentId,
      generation: 3,
      update: toBase64(new Uint8Array([0, 0])),
      serverSeq: 6,
      stateHash: digest('b'),
    });
    expect(connected.head.store.getSnapshot()).toMatchObject({
      serverSequence: 5,
      connectivity: 'failed',
    });
    await connected.client.dispose();
  });

  it.each([
    [
      'cross-document',
      { documentId: 'other-document', generation: 3, serverSeq: 6 },
      'failed',
    ],
    [
      'cross-generation',
      { documentId, generation: 4, serverSeq: 6 },
      'reconnecting',
    ],
    ['gap', { documentId, generation: 3, serverSeq: 7 }, 'online'],
  ] as const)(
    'never applies a %s head frame inline',
    async (label, fences, connectivity) => {
      const doc = await openDoc();
      const fetchPage = vi.fn(() => new Promise<Response>(() => undefined));
      const connected = await startConnected({
        doc,
        fetch: fetchPage as unknown as typeof fetch,
      });
      const server = new Y.Doc();
      Y.applyUpdate(server, Y.encodeStateAsUpdate(doc.ydoc));
      const update = captureUpdate(server, () => {
        server.getMap('meta').set('forbidden-marker', true);
      });
      connected.socket.message({
        kind: 'headAdvanced',
        updateId: 'server-frame',
        update: toBase64(update),
        stateHash: nextStateHash(digest('a'), update),
        ...fences,
      });
      expect(doc.ydoc.getMap('meta').has('forbidden-marker')).toBe(false);
      expect(connected.head.store.getSnapshot()).toMatchObject({
        serverSequence: 5,
        connectivity,
      });
      // A gap is repaired by replaying the canonical log, never inline.
      expect(fetchPage).toHaveBeenCalledTimes(label === 'gap' ? 1 : 0);
      await connected.client.dispose();
      server.destroy();
    },
  );

  it('rejects an inline head frame with an invalid chained hash before apply', async () => {
    const doc = await openDoc();
    const connected = await startConnected({ doc });
    const server = new Y.Doc();
    Y.applyUpdate(server, Y.encodeStateAsUpdate(doc.ydoc));
    const update = captureUpdate(server, () => {
      server.getMap('meta').set('invalid-hash-marker', true);
    });
    connected.socket.message({
      kind: 'headAdvanced',
      documentId,
      generation: 3,
      updateId: 'server-invalid-hash',
      update: toBase64(update),
      serverSeq: 6,
      stateHash: digest('f'),
    });
    expect(doc.ydoc.getMap('meta').has('invalid-hash-marker')).toBe(false);
    expect(connected.head.store.getSnapshot().connectivity).toBe('failed');
    await connected.client.dispose();
    server.destroy();
  });

  it('deduplicates exact update identity and quarantines an identity conflict', async () => {
    const doc = await openDoc();
    const connected = await startConnected({ doc });
    const server = new Y.Doc();
    Y.applyUpdate(server, Y.encodeStateAsUpdate(doc.ydoc));
    const update = captureUpdate(server, () => {
      server.getMap('meta').set('once', 1);
    });
    const frame = {
      kind: 'headAdvanced',
      documentId,
      generation: 3,
      updateId: 'stable-server-id',
      update: toBase64(update),
      serverSeq: 6,
      stateHash: nextStateHash(digest('a'), update),
    };

    connected.socket.message(frame);
    connected.socket.message(frame);
    expect(connected.head.store.getSnapshot()).toMatchObject({
      serverSequence: 6,
      connectivity: 'online',
    });

    connected.socket.message({
      ...frame,
      update: toBase64(new Uint8Array([0, 0])),
    });
    expect(connected.head.store.getSnapshot().connectivity).toBe('failed');
    await connected.client.dispose();
    server.destroy();
  });

  it('queues permitted offline edits and reuses the stable update identity after reconnect', async () => {
    const doc = await openDoc();
    const first = new FakeSocket();
    const second = new FakeSocket();
    const sockets = [first, second];
    const head = createWorkspaceHeadController(documentId);
    const createUpdateId = vi.fn(() => 'stable-local-id');
    const client = createWorkspaceRealtimeClient({
      document: doc,
      endpoint: 'wss://crystal.test/realtime/workspace',
      webSocketProtocols: ['crystal-workspace-v2', 'csrf-proof'],
      head,
      webSocketFactory: () => sockets.shift()!,
      createUpdateId,
      scheduleReconnect: () => () => undefined,
    });
    const started = client.start();
    first.open();
    first.message(accepted(doc));
    await started;
    first.serverClose();
    doc.ydoc.transact(() => {
      doc.ydoc.getMap('meta').set('offline-human-edit', true);
    }, doc);
    expect(
      first.sent.filter((frame) => JSON.parse(frame).kind === 'update'),
    ).toHaveLength(0);

    const reconnected = client.retryConnection();
    second.open();
    const hello = JSON.parse(second.sent[0]!);
    expect(hello.cursor).toEqual({
      generation: 3,
      serverSeq: 5,
      stateHash: digest('a'),
    });
    second.message(accepted(doc));
    await reconnected;
    const updateFrame = second.sent
      .map((frame) => JSON.parse(frame))
      .find((frame) => frame.kind === 'update');
    expect(updateFrame).toMatchObject({
      documentId,
      generation: 3,
      updateId: 'stable-local-id',
    });
    expect(createUpdateId).toHaveBeenCalledTimes(1);
    await client.dispose();
  });

  it('advances authority only after the server accepts the exact queued local update', async () => {
    const doc = await openDoc();
    const connected = await startConnected({ doc });
    connected.socket.sent.length = 0;
    doc.ydoc.transact(() => {
      doc.ydoc.getMap('meta').set('accepted-human-edit', true);
    }, doc);
    const updateFrame = connected.socket.sent
      .map((frame) => JSON.parse(frame))
      .find((frame) => frame.kind === 'update');
    const update = Uint8Array.from(Buffer.from(updateFrame.update, 'base64'));
    const acceptedStateHash = nextStateHash(digest('a'), update);
    expect(connected.head.store.getSnapshot().serverSequence).toBe(5);

    const acceptance = {
      kind: 'updateAccepted',
      documentId,
      generation: 3,
      updateId: 'update-local-1',
      serverSeq: 6,
      stateHash: acceptedStateHash,
    };
    connected.socket.message(acceptance);
    connected.socket.message(acceptance);

    expect(connected.head.store.getSnapshot()).toMatchObject({
      serverSequence: 6,
      stateHash: acceptedStateHash,
      connectivity: 'online',
    });
    await connected.client.dispose();
  });

  it('replays ordered missing updates and proves clients on different sockets converge', async () => {
    const firstDoc = await openDoc();
    const secondDoc = await openDoc();
    const first = await startConnected({ doc: firstDoc });
    const second = await startConnected({ doc: secondDoc });
    const server = new Y.Doc();
    const firstUpdate = captureUpdate(server, () => {
      server.getMap('meta').set('cross-instance-a', 1);
    });
    const secondUpdate = captureUpdate(server, () => {
      server.getMap('meta').set('cross-instance-b', 2);
    });
    const firstHash = nextStateHash(digest('a'), firstUpdate);
    const secondHash = nextStateHash(firstHash, secondUpdate);
    const reconnectFrame = {
      kind: 'missingUpdates',
      access: 'editor',
      documentId,
      generation: 3,
      currentServerSeq: 7,
      stateHash: secondHash,
      updates: [
        {
          documentId,
          generation: 3,
          updateId: 'cross-instance-1',
          update: toBase64(firstUpdate),
          serverSeq: 6,
          stateHash: firstHash,
        },
        {
          documentId,
          generation: 3,
          updateId: 'cross-instance-2',
          update: toBase64(secondUpdate),
          serverSeq: 7,
          stateHash: secondHash,
        },
      ],
    };

    first.socket.message(reconnectFrame);
    second.socket.message(reconnectFrame);

    expect(firstDoc.ydoc.getMap('meta').get('cross-instance-b')).toBe(2);
    expect(secondDoc.ydoc.getMap('meta').get('cross-instance-b')).toBe(2);
    expect(first.head.store.getSnapshot()).toMatchObject({
      serverSequence: 7,
      stateHash: secondHash,
    });
    expect(second.head.store.getSnapshot()).toMatchObject({
      serverSequence: 7,
      stateHash: secondHash,
    });
    await Promise.all([first.client.dispose(), second.client.dispose()]);
    server.destroy();
  });

  it('never publishes a client mutation of a protected WorkspaceDoc root', async () => {
    const doc = await openDoc();
    const connected = await startConnected({ doc });
    connected.socket.sent.length = 0;

    doc.ydoc.transact(() => {
      doc.ydoc.getMap('designAgentCommits').set('forged', 'client-write');
    }, doc);

    expect(connected.socket.sent).toEqual([]);
    expect(connected.head.store.getSnapshot().connectivity).toBe('failed');
    await connected.client.dispose();
  });

  it.each(['kicked', 'rejected'] as const)(
    'stops without reconnecting when the server quarantines the document (%s)',
    async (kind) => {
      const doc = await openDoc();
      const revoked = vi.fn(async () => null);
      const reconnect = backoffScheduler();
      const socket = new FakeSocket();
      const head = createWorkspaceHeadController(doc.id);
      const client = createWorkspaceRealtimeClient({
        document: doc,
        endpoint: 'wss://crystal.test/realtime/workspace',
        webSocketProtocols: ['crystal-workspace-v2', 'csrf-proof'],
        head,
        webSocketFactory: () => socket,
        scheduleReconnect: reconnect.schedule,
        reauthorizeWebSocketProtocols: revoked,
      });
      const started = client.start();
      socket.open();
      if (kind === 'kicked') {
        socket.message(accepted(doc));
        await started;
        socket.message({
          kind: 'kicked',
          documentId,
          generation: 3,
          reason: 'document-integrity',
        });
      } else {
        socket.message({ kind: 'rejected', reason: 'document-integrity' });
        await expect(started).rejects.toThrow('DOCUMENT_INTEGRITY_FAILED');
      }
      socket.serverClose(1011);
      expect(head.store.getSnapshot()).toMatchObject({
        connectivity: 'failed',
        syncFailure: 'document-integrity',
      });
      expect(socket.closeCalls).toEqual([[1000, 'document integrity']]);
      expect(revoked).not.toHaveBeenCalled();
      expect(reconnect.schedule).not.toHaveBeenCalled();
      doc.ydoc.transact(() => doc.ydoc.getMap('meta').set('kept', 1), doc);
      expect(doc.ydoc.getMap('meta').get('kept')).toBe(1);
      await client.dispose();
    },
  );

  it('verifies a full-snapshot compaction fallback before applying it', async () => {
    const doc = await openDoc();
    const socket = new FakeSocket();
    const head = createWorkspaceHeadController(documentId);
    const client = createWorkspaceRealtimeClient({
      document: doc,
      endpoint: 'wss://crystal.test/realtime/workspace',
      webSocketProtocols: ['crystal-workspace-v2', 'csrf-proof'],
      head,
      webSocketFactory: () => socket,
      scheduleReconnect: () => () => undefined,
    });
    const server = new Y.Doc();
    Y.applyUpdate(server, Y.encodeStateAsUpdate(doc.ydoc));
    server.getMap('meta').set('from-full-snapshot', true);
    const snapshot = Y.encodeStateAsUpdate(server);
    const started = client.start();
    socket.open();
    socket.message({
      kind: 'needsFullSnapshot',
      documentId,
      generation: 8,
      currentServerSeq: 44,
      stateHash: digest('e'),
      snapshotUpdateDigest: `sha256:${sha256(snapshot)}`,
      stateVector: toBase64(Y.encodeStateVector(server)),
      snapshot: toBase64(snapshot),
    });

    await started;
    expect(doc.ydoc.getMap('meta').get('from-full-snapshot')).toBe(true);
    expect(head.store.getSnapshot()).toMatchObject({
      generation: 8,
      serverSequence: 44,
      stateHash: digest('e'),
    });
    await client.dispose();
    server.destroy();
  });

  it('rejects a compaction snapshot whose bytes do not match its digest', async () => {
    const doc = await openDoc();
    const socket = new FakeSocket();
    const head = createWorkspaceHeadController(documentId);
    const client = createWorkspaceRealtimeClient({
      document: doc,
      endpoint: 'wss://crystal.test/realtime/workspace',
      webSocketProtocols: ['crystal-workspace-v2', 'csrf-proof'],
      head,
      webSocketFactory: () => socket,
      scheduleReconnect: () => () => undefined,
    });
    const started = client.start();
    socket.open();
    socket.message({
      kind: 'needsFullSnapshot',
      documentId,
      generation: 8,
      currentServerSeq: 44,
      stateHash: digest('e'),
      snapshotUpdateDigest: digest('f'),
      stateVector: toBase64(Y.encodeStateVector(doc.ydoc)),
      snapshot: toBase64(Y.encodeStateAsUpdate(doc.ydoc)),
    });

    await expect(started).rejects.toBeInstanceOf(
      WorkspaceRealtimeProtocolError,
    );
    expect(head.store.getSnapshot()).toMatchObject({
      serverSequence: null,
      connectivity: 'failed',
    });
    await client.dispose();
  });

  it('marks a revoked or expired authenticated session unavailable without reconnecting', async () => {
    const doc = await openDoc();
    const connected = await startConnected({ doc });

    connected.socket.message({
      kind: 'kicked',
      documentId,
      generation: 3,
      reason: 'unauthenticated',
    });

    expect(connected.head.store.getSnapshot()).toMatchObject({
      serverSequence: 5,
      connectivity: 'revoked',
    });
    await connected.client.dispose();
  });
});

describe('canonical head reconciliation', () => {
  function twoEdits(doc: WorkspaceDoc) {
    const { server, bytes: first } = remoteEdit(doc, (s) =>
      s.getMap('meta').set('replayed-a', 1),
    );
    const second = captureUpdate(server, () =>
      server.getMap('meta').set('replayed-b', 2),
    );
    server.destroy();
    return replayRows([{ bytes: first }, { bytes: second }]);
  }

  it('replays missing rows in order when the head advances by two', async () => {
    const doc = await openDoc();
    const rows = twoEdits(doc);
    const fetchPage = replayServer(rows);
    const { client, head, socket } = await startConnected({
      doc,
      fetch: fetchPage as unknown as typeof fetch,
    });
    socket.message({
      kind: 'headAdvanced',
      documentId,
      generation: 3,
      serverSeq: 7,
      stateHash: rows[1]!.stateHash,
    });
    await vi.waitFor(() =>
      expect(head.store.getSnapshot().serverSequence).toBe(7),
    );
    expect(head.store.getSnapshot()).toMatchObject({
      connectivity: 'online',
      stateHash: rows[1]!.stateHash,
    });
    expect(doc.ydoc.getMap('meta').get('replayed-a')).toBe(1);
    expect(doc.ydoc.getMap('meta').get('replayed-b')).toBe(2);
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(fetchPage).toHaveBeenCalledWith(
      'https://crystal.test/rpc/documents/document-1/updates?generation=3&afterSeq=5',
      expect.objectContaining({ cache: 'no-store', redirect: 'error' }),
    );
    await client.dispose();
  });

  it('applies an inline update before it publishes the next verified head, without HTTP', async () => {
    const doc = await openDoc();
    const { server, bytes } = remoteEdit(doc, (s) =>
      s.getMap('meta').set('inline', true),
    );
    const fetchPage = replayServer([]);
    const { client, head, socket } = await startConnected({
      doc,
      fetch: fetchPage as unknown as typeof fetch,
    });
    const stateHash = nextStateHash(digest('a'), bytes);
    const whenPublished = vi.fn();
    const unsubscribe = head.store.subscribe(() => {
      if (head.store.getSnapshot().serverSequence === 6) {
        whenPublished(doc.ydoc.getMap('meta').get('inline'));
      }
    });
    try {
      socket.message({
        kind: 'headAdvanced',
        documentId,
        generation: 3,
        serverSeq: 6,
        stateHash,
        updateId: 'inline-6',
        update: toBase64(bytes),
      });
      expect(head.store.getSnapshot()).toMatchObject({
        serverSequence: 6,
        stateHash,
      });
      expect(whenPublished).toHaveBeenCalledExactlyOnceWith(true);
      expect(fetchPage).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
      await client.dispose();
      server.destroy();
    }
  });

  it('ignores an unchanged periodic advertisement and fails closed on a conflicting one', async () => {
    const doc = await openDoc();
    const fetchPage = replayServer([]);
    const { client, head, socket } = await startConnected({
      doc,
      fetch: fetchPage as unknown as typeof fetch,
    });
    const advertise = (stateHash: string) =>
      socket.message({
        kind: 'headAdvanced',
        documentId,
        generation: 3,
        serverSeq: 5,
        stateHash,
      });
    advertise(digest('a'));
    expect(head.store.getSnapshot().connectivity).toBe('online');
    advertise(digest('b'));
    expect(head.store.getSnapshot().connectivity).toBe('failed');
    expect(fetchPage).not.toHaveBeenCalled();
    await client.dispose();
  });

  it('fetches the 5 MiB binary row by its sequence and hashes it once with WebCrypto', async () => {
    const size = 5 * 1024 * 1024;
    const doc = await openDoc();
    const { server, bytes } = remoteEdit(doc, (s) =>
      s.getMap('meta').set('large', new Uint8Array(size).fill(3)),
    );
    server.destroy();
    const rows = replayRows([{ bytes, inline: false }]);
    const fetchPage = replayServer(rows);
    const { client, head, socket } = await startConnected({
      doc,
      fetch: fetchPage as unknown as typeof fetch,
    });
    const digest = vi.spyOn(crypto.subtle, 'digest');
    vi.mocked(sha256).mockClear();
    try {
      socket.message({
        kind: 'headAdvanced',
        documentId,
        generation: 3,
        serverSeq: 6,
        stateHash: rows[0]!.stateHash,
      });
      await vi.waitFor(() =>
        expect(head.store.getSnapshot().serverSequence).toBe(6),
      );
      const applied = doc.ydoc.getMap('meta').get('large') as Uint8Array;
      expect(applied.byteLength).toBe(size);
      expect(fetchPage.mock.calls.map(([url]) => url)).toEqual([
        'https://crystal.test/rpc/documents/document-1/updates?generation=3&afterSeq=5',
        'https://crystal.test/rpc/documents/document-1/updates/6?generation=3',
      ]);
      const isRow = (value: unknown) =>
        ArrayBuffer.isView(value) && value.byteLength >= size;
      expect(digest.mock.calls.filter(([, data]) => isRow(data))).toHaveLength(
        1,
      );
      expect(
        vi.mocked(sha256).mock.calls.filter(([value]) => isRow(value)),
      ).toEqual([]);
    } finally {
      digest.mockRestore();
      await client.dispose();
    }
  });

  it('coalesces duplicate and concurrent hints into one single-flight replay', async () => {
    const doc = await openDoc();
    const rows = twoEdits(doc);
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const fetchPage = replayServer(rows, { gate });
    const { client, head, socket } = await startConnected({
      doc,
      fetch: fetchPage as unknown as typeof fetch,
    });
    for (const [serverSeq, row] of [
      [6, rows[0]!],
      [7, rows[1]!],
      [7, rows[1]!],
      [6, rows[0]!],
    ] as const)
      socket.message({
        kind: 'headAdvanced',
        documentId,
        generation: 3,
        serverSeq,
        stateHash: row.stateHash,
      });
    open();
    await vi.waitFor(() =>
      expect(head.store.getSnapshot().serverSequence).toBe(7),
    );
    expect(pageCalls(fetchPage)).toHaveLength(1);
    expect(head.store.getSnapshot().connectivity).toBe('online');
    await client.dispose();
  });

  it('treats a revoked binary row read as revoked access without applying it', async () => {
    const doc = await openDoc();
    const { server, bytes } = remoteEdit(doc, (s) =>
      s.getMap('meta').set('secret', true),
    );
    const rows = replayRows([{ bytes, inline: false }]);
    const fetchPage = replayServer(rows, { rowStatus: 403 });
    const { client, head, socket } = await startConnected({
      doc,
      fetch: fetchPage as unknown as typeof fetch,
    });
    socket.message({
      kind: 'headAdvanced',
      documentId,
      generation: 3,
      serverSeq: 6,
      stateHash: rows[0]!.stateHash,
    });
    await vi.waitFor(() =>
      expect(head.store.getSnapshot().connectivity).toBe('revoked'),
    );
    expect(head.store.getSnapshot().serverSequence).toBe(5);
    expect(doc.ydoc.getMap('meta').has('secret')).toBe(false);
    await client.dispose();
    server.destroy();
  });

  it('re-bootstraps from the fenced snapshot handshake when history is unavailable', async () => {
    const doc = await openDoc();
    const { server, bytes } = remoteEdit(doc, (s) =>
      s.getMap('meta').set('compacted', true),
    );
    const rows = replayRows([{ bytes }]);
    const fetchPage = replayServer(rows, { pageStatus: 410 });
    const sockets = [new FakeSocket(), new FakeSocket()];
    const backoff = backoffScheduler();
    const { client, head, socket, factory } = await startConnected({
      doc,
      socket: sockets[0],
      fetch: fetchPage as unknown as typeof fetch,
      scheduleReconnect: backoff.schedule,
    });
    factory.mockImplementation(() => sockets[1]!);
    socket.message({
      kind: 'headAdvanced',
      documentId,
      generation: 3,
      serverSeq: 6,
      stateHash: rows[0]!.stateHash,
    });
    await vi.waitFor(() =>
      expect(head.store.getSnapshot().connectivity).toBe('reconnecting'),
    );
    expect(factory).toHaveBeenCalledTimes(1);
    backoff.fire();
    expect(factory).toHaveBeenCalledTimes(2);
    sockets[1]!.open();
    sockets[1]!.message(
      accepted(doc, {
        currentServerSeq: 6,
        stateHash: rows[0]!.stateHash,
        stateVector: toBase64(Y.encodeStateVector(server)),
        sync: toBase64(
          Y.encodeStateAsUpdate(server, Y.encodeStateVector(doc.ydoc)),
        ),
      }),
    );
    await vi.waitFor(() =>
      expect(head.store.getSnapshot()).toMatchObject({
        connectivity: 'online',
        serverSequence: 6,
      }),
    );
    expect(doc.ydoc.getMap('meta').get('compacted')).toBe(true);
    await client.dispose();
    server.destroy();
  });

  it('fails closed on a replayed row whose chained state hash does not match', async () => {
    const doc = await openDoc();
    const { server, bytes } = remoteEdit(doc, (s) =>
      s.getMap('meta').set('tampered', true),
    );
    const [row] = replayRows([{ bytes }]);
    const fetchPage = replayServer([{ ...row!, stateHash: digest('f') }]);
    const { client, head, socket } = await startConnected({
      doc,
      fetch: fetchPage as unknown as typeof fetch,
    });
    socket.message({
      kind: 'headAdvanced',
      documentId,
      generation: 3,
      serverSeq: 6,
      stateHash: digest('f'),
    });
    await vi.waitFor(() =>
      expect(head.store.getSnapshot().connectivity).toBe('failed'),
    );
    expect(head.store.getSnapshot().serverSequence).toBe(5);
    expect(doc.ydoc.getMap('meta').has('tampered')).toBe(false);
    await client.dispose();
    server.destroy();
  });

  it.each(['viewer', 'editor'] as const)(
    'never queues the local schema upgrade of authoritative state (%s)',
    async (access) => {
      const doc = await openDoc();
      // Every queued local update is frozen first: the spy sees the queue.
      const freezeRealtimeUpdate = vi.fn(async () => undefined);
      const { client, socket } = await startConnected({
        doc,
        access,
        freezeRealtimeUpdate,
      });
      const sentBefore = socket.sent.length;
      // The registered upgrade, as WorkspaceDoc applies it to a head still at 5.
      const upgraded = new Y.Doc();
      Y.applyUpdate(upgraded, Y.encodeStateAsUpdate(doc.ydoc));
      const vector = Y.encodeStateVector(upgraded);
      upgraded.getMap('meta').set('storeVersion', 7);
      Y.applyUpdate(
        doc.ydoc,
        Y.encodeStateAsUpdate(upgraded, vector),
        WORKSPACE_SCHEMA_UPGRADE_ORIGIN,
      );
      upgraded.destroy();
      expect(freezeRealtimeUpdate).not.toHaveBeenCalled();
      expect(socket.sent.slice(sentBefore)).toEqual([]);
      // An ordinary local edit is still queued.
      doc.ydoc.transact(
        () => doc.ydoc.getMap('meta').set('local', 'edit'),
        doc,
      );
      expect(freezeRealtimeUpdate).toHaveBeenCalledTimes(1);
      await client.dispose();
    },
  );

  it('keeps a pending local edit unchanged across replay and retries it on reconnect', async () => {
    const doc = await openDoc();
    const rows = twoEdits(doc);
    const fetchPage = replayServer(rows);
    const sockets = [new FakeSocket(), new FakeSocket()];
    const { client, head, socket, factory } = await startConnected({
      doc,
      socket: sockets[0],
      fetch: fetchPage as unknown as typeof fetch,
    });
    factory.mockImplementation(() => sockets[1]!);
    doc.ydoc.transact(() => doc.ydoc.getMap('meta').set('local', 'edit'), doc);
    const sent = JSON.parse(socket.sent[1]!);
    expect(sent).toMatchObject({ kind: 'update', updateId: 'update-local-1' });
    socket.message({
      kind: 'headAdvanced',
      documentId,
      generation: 3,
      serverSeq: 7,
      stateHash: rows[1]!.stateHash,
    });
    await vi.waitFor(() =>
      expect(head.store.getSnapshot().serverSequence).toBe(7),
    );
    socket.serverClose();
    const reconnect = client.retryConnection();
    sockets[1]!.open();
    sockets[1]!.message(
      accepted(doc, { currentServerSeq: 7, stateHash: rows[1]!.stateHash }),
    );
    await reconnect;
    const retried = JSON.parse(sockets[1]!.sent[1]!);
    expect(retried).toEqual(sent);
    const update = Uint8Array.from(Buffer.from(sent.update, 'base64'));
    sockets[1]!.message({
      kind: 'updateAccepted',
      documentId,
      generation: 3,
      updateId: 'update-local-1',
      serverSeq: 8,
      stateHash: nextStateHash(rows[1]!.stateHash, update),
    });
    expect(head.store.getSnapshot()).toMatchObject({
      serverSequence: 8,
      connectivity: 'online',
    });
    await client.dispose();
  });

  it('replays through an own accepted update that arrives after a sequence gap', async () => {
    const doc = await openDoc();
    const { server, bytes: remote } = remoteEdit(doc, (s) =>
      s.getMap('meta').set('remote-first', true),
    );
    const fetchPage = vi.fn();
    const { client, head, socket } = await startConnected({
      doc,
      fetch: fetchPage as unknown as typeof fetch,
    });
    doc.ydoc.transact(() => doc.ydoc.getMap('meta').set('mine', 1), doc);
    const sent = JSON.parse(socket.sent[1]!);
    const local = Uint8Array.from(Buffer.from(sent.update, 'base64'));
    const rows = replayRows([
      { bytes: remote },
      { bytes: local, updateId: 'update-local-1' },
    ]);
    fetchPage.mockImplementation(replayServer(rows));
    socket.message({
      kind: 'updateAccepted',
      documentId,
      generation: 3,
      updateId: 'update-local-1',
      serverSeq: 7,
      stateHash: rows[1]!.stateHash,
    });
    await vi.waitFor(() =>
      expect(head.store.getSnapshot().serverSequence).toBe(7),
    );
    expect(head.store.getSnapshot().connectivity).toBe('online');
    expect(doc.ydoc.getMap('meta').get('remote-first')).toBe(true);
    doc.ydoc.transact(() => doc.ydoc.getMap('meta').set('mine', 2), doc);
    expect(JSON.parse(socket.sent.at(-1)!).updateId).toBe('update-local-2');
    await client.dispose();
    server.destroy();
  });

  it('advances the server sequence for a deletion-only update that leaves the state vector unchanged', async () => {
    const doc = await openDoc();
    doc.ydoc.getMap('meta').set('doomed', true);
    const server = new Y.Doc();
    Y.applyUpdate(server, Y.encodeStateAsUpdate(doc.ydoc));
    const before = Y.encodeStateVector(server);
    const deletion = captureUpdate(server, () =>
      server.getMap('meta').delete('doomed'),
    );
    expect(Y.encodeStateVector(server)).toEqual(before);
    const rows = replayRows([{ bytes: deletion }]);
    const fetchPage = replayServer(rows);
    const { client, head, socket } = await startConnected({
      doc,
      fetch: fetchPage as unknown as typeof fetch,
    });
    socket.message({
      kind: 'headAdvanced',
      documentId,
      generation: 3,
      serverSeq: 6,
      stateHash: rows[0]!.stateHash,
    });
    await vi.waitFor(() =>
      expect(head.store.getSnapshot().serverSequence).toBe(6),
    );
    expect(doc.ydoc.getMap('meta').has('doomed')).toBe(false);
    expect(Y.encodeStateVector(doc.ydoc)).toEqual(before);
    await client.dispose();
    server.destroy();
  });

  it('never applies or publishes a replay started on a socket that has since closed', async () => {
    const doc = await openDoc();
    const rows = twoEdits(doc);
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const fetchPage = replayServer(rows, { gate });
    const sockets = [new FakeSocket(), new FakeSocket()];
    const { client, head, socket, factory } = await startConnected({
      doc,
      socket: sockets[0],
      fetch: fetchPage as unknown as typeof fetch,
    });
    factory.mockImplementation(() => sockets[1]!);
    socket.message({
      kind: 'headAdvanced',
      documentId,
      generation: 3,
      serverSeq: 7,
      stateHash: rows[1]!.stateHash,
    });
    await vi.waitFor(() => expect(fetchPage).toHaveBeenCalledOnce());
    const signal = fetchPage.mock.calls[0]![1]!.signal as AbortSignal;
    socket.serverClose();
    expect(signal.aborted).toBe(true);
    const reconnect = client.retryConnection();
    sockets[1]!.open();
    sockets[1]!.message(accepted(doc));
    await reconnect;
    open();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(doc.ydoc.getMap('meta').has('replayed-a')).toBe(false);
    expect(head.store.getSnapshot()).toMatchObject({
      serverSequence: 5,
      connectivity: 'online',
    });
    await client.dispose();
  });

  type ReplayFailure = readonly [
    failure: 'network' | 'body' | 'range' | 'lagging' | number,
    where: 'page' | 'row',
  ];

  function replayWithFailures(
    rows: readonly ReplayRow[],
    failures: readonly ReplayFailure[],
  ) {
    const pending = [...failures];
    const healthy = replayServer(rows);
    return vi.fn(async (input: string, init?: RequestInit) => {
      const isRow = /\/updates\/\d+/.test(new URL(input).pathname);
      const next = pending[0];
      if (!next || (next[1] === 'row') !== isRow) return healthy(input, init);
      pending.shift();
      const [failure] = next;
      if (failure === 'network') throw new TypeError('Failed to fetch');
      if (failure === 'range') throw new RangeError('allocation failed');
      if (failure === 'body') return brokenBody();
      if (failure === 'lagging')
        return new Response(
          JSON.stringify({
            documentId,
            generation: 3,
            headSeq: 5,
            headStateHash: digest('a'),
            items: [],
            nextSeq: 5,
            hasMore: false,
          }),
        );
      return new Response(JSON.stringify({ error: 'UNAVAILABLE' }), {
        status: failure,
      });
    });
  }

  it('retries one announced head through each page and binary-row failure without reconnecting', async () => {
    const doc = await openDoc();
    const rows = replayRows(
      twoEdits(doc).map((row, index) => ({
        bytes: row.bytes,
        inline: index !== 0,
      })),
    );
    const failures = [
      ['network', 'page'],
      [500, 'page'],
      [503, 'page'],
      [503, 'row'],
      ['lagging', 'page'],
      [429, 'page'],
      [408, 'page'],
      [425, 'page'],
      [502, 'page'],
      [504, 'row'],
      ['body', 'page'],
      ['body', 'row'],
    ] as const satisfies readonly ReplayFailure[];
    const fetchPage = replayWithFailures(rows, failures);
    const reconnect = backoffScheduler();
    const replay = backoffScheduler();
    const { client, head, socket, factory } = await startConnected({
      doc,
      fetch: fetchPage as unknown as typeof fetch,
      scheduleReconnect: reconnect.schedule,
      replayRetryBackoff: { schedule: replay.schedule, reset: vi.fn() },
    });
    try {
      socket.message({
        kind: 'headAdvanced',
        documentId,
        generation: 3,
        serverSeq: 7,
        stateHash: rows[1]!.stateHash,
      });
      let fetches = 0;
      for (const [index, [failure, where]] of failures.entries()) {
        const label = `${where} ${failure}`;
        await vi.waitFor(
          () => {
            expect(replay.schedule, label).toHaveBeenCalledTimes(index + 1);
          },
          { interval: 1 },
        );
        expect(replay.pending(), label).toBe(1);
        fetches += where === 'row' ? 2 : 1;
        expect(fetchPage, label).toHaveBeenCalledTimes(fetches);
        expect(fetchPage.mock.lastCall?.[0], label).toContain(
          where === 'row' ? '/updates/6?' : '/updates?',
        );
        expect(head.store.getSnapshot(), label).toMatchObject({
          serverSequence: 5,
          connectivity: 'online',
        });
        expect(doc.ydoc.getMap('meta').has('replayed-a'), label).toBe(false);
        if (index === 0) {
          await new Promise((resolve) => setTimeout(resolve, 10));
          expect(fetchPage).toHaveBeenCalledTimes(fetches);
        }
        replay.fire();
      }
      await vi.waitFor(
        () => {
          expect(head.store.getSnapshot()).toMatchObject({
            serverSequence: 7,
            connectivity: 'online',
          });
        },
        { interval: 1 },
      );
      expect(fetchPage).toHaveBeenCalledTimes(fetches + 2);
      expect(doc.ydoc.getMap('meta').get('replayed-a')).toBe(1);
      expect(doc.ydoc.getMap('meta').get('replayed-b')).toBe(2);
      expect(reconnect.schedule).not.toHaveBeenCalled();
      expect(socket.closeCalls).toEqual([]);
      expect(factory).toHaveBeenCalledTimes(1);
      expect(
        fetchPage.mock.calls.every(([url]) =>
          new URL(url).pathname.includes('/updates'),
        ),
      ).toBe(true);
    } finally {
      await client.dispose();
    }
  });

  it.each([
    ['HTTP 404', 404],
    ['HTTP 400', 400],
    ['HTTP 501', 501],
    ['a RangeError from fetch', 'range'],
    ['a missing platform digest API', 'no-digest'],
  ] as const)(
    'fails closed on a deterministic replay error instead of retrying: %s',
    async (_label, failure) => {
      const doc = await openDoc();
      const rows = twoEdits(doc);
      const fetchPage =
        failure === 'no-digest'
          ? replayServer(rows)
          : replayWithFailures(rows, [[failure, 'page']]);
      if (failure === 'no-digest')
        vi.stubGlobal('crypto', {
          randomUUID: () => crypto.randomUUID(),
          subtle: undefined,
        });
      const reconnect = backoffScheduler();
      const replay = backoffScheduler();
      const { client, head, socket, factory } = await startConnected({
        doc,
        fetch: fetchPage as unknown as typeof fetch,
        scheduleReconnect: reconnect.schedule,
        replayRetryBackoff: { schedule: replay.schedule, reset: vi.fn() },
      });
      socket.message({
        kind: 'headAdvanced',
        documentId,
        generation: 3,
        serverSeq: 7,
        stateHash: rows[1]!.stateHash,
      });
      await vi.waitFor(() =>
        expect(head.store.getSnapshot().connectivity).toBe('failed'),
      );
      expect(replay.schedule).not.toHaveBeenCalled();
      expect(reconnect.schedule).not.toHaveBeenCalled();
      expect(factory).toHaveBeenCalledTimes(1);
      await client.dispose();
    },
  );

  it.each(['access', 'credentials'] as const)(
    'recovers and sends retained local edits when %s lookup fails during reconnect',
    async (failure) => {
      const doc = await openDoc();
      const reconnect = backoffScheduler();
      const sockets: FakeSocket[] = [];
      const head = createWorkspaceHeadController(doc.id);
      let unavailable = false;
      const lookup = async () => {
        if (unavailable) throw new TypeError('Failed to fetch');
      };
      const client = createWorkspaceRealtimeClient({
        document: doc,
        endpoint: 'wss://crystal.test/realtime/workspace',
        head,
        webSocketProtocols: async () => {
          if (failure === 'credentials') await lookup();
          return ['crystal-workspace-v2', 'csrf-proof'];
        },
        refreshAccess: failure === 'access' ? lookup : undefined,
        webSocketFactory: () => {
          const socket = new FakeSocket();
          sockets.push(socket);
          return socket;
        },
        scheduleReconnect: reconnect.schedule,
      });
      try {
        const started = client.start();
        await vi.waitFor(() => expect(sockets).toHaveLength(1));
        sockets[0]!.open();
        sockets[0]!.message(accepted(doc));
        await started;
        unavailable = true;
        sockets[0]!.serverClose();
        doc.ydoc.transact(
          () => doc.ydoc.getMap('meta').set('kept-through-outage', 1),
          doc,
        );
        reconnect.fire();
        await vi.waitFor(() => expect(reconnect.pending()).toBe(1));
        expect(sockets).toHaveLength(1);
        unavailable = false;
        reconnect.fire();
        await vi.waitFor(() => expect(sockets).toHaveLength(2));
        sockets[1]!.open();
        sockets[1]!.message(accepted(doc));
        await vi.waitFor(() =>
          expect(head.store.getSnapshot().connectivity).toBe('online'),
        );
        expect(doc.ydoc.getMap('meta').get('kept-through-outage')).toBe(1);
        expect(
          sockets[1]!.sent.map((frame) => JSON.parse(frame).kind),
        ).toContain('update');
      } finally {
        await client.dispose();
      }
    },
  );

  it('retryConnection recovers from failed and sends pending local edits', async () => {
    const doc = await openDoc();
    const rows = twoEdits(doc);
    const { client, head, socket, factory } = await startConnected({
      doc,
      fetch: replayServer(rows, { pageStatus: 404 }) as unknown as typeof fetch,
    });
    socket.message({
      kind: 'headAdvanced',
      documentId,
      generation: 3,
      serverSeq: 7,
      stateHash: rows[1]!.stateHash,
    });
    await vi.waitFor(() =>
      expect(head.store.getSnapshot().connectivity).toBe('failed'),
    );
    doc.ydoc.transact(() => doc.ydoc.getMap('meta').set('kept', 1), doc);
    const updates = () =>
      socket.sent.filter((frame) => JSON.parse(frame).kind === 'update');
    expect(updates()).toHaveLength(0);
    const retried = client.retryConnection();
    socket.open();
    socket.message(accepted(doc));
    await retried;
    expect(factory).toHaveBeenCalledTimes(2);
    expect(head.store.getSnapshot().connectivity).toBe('online');
    expect(updates()).toHaveLength(1);
    await client.dispose();
  });

  it('reports degraded after 10 s without replay progress, and returns online when the head is reached', async () => {
    const doc = await openDoc();
    const rows = twoEdits(doc);
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const timer = timerRecorder();
    const { client, head, socket } = await startConnected({
      doc,
      fetch: replayServer(rows, { gate }) as unknown as typeof fetch,
      setTimer: timer.setTimer,
    });
    socket.message({
      kind: 'headAdvanced',
      documentId,
      generation: 3,
      serverSeq: 7,
      stateHash: rows[1]!.stateHash,
    });
    expect(timer.live(10_000)).toHaveLength(1);
    timer.live(10_000)[0]!.fire();
    expect(head.store.getSnapshot().connectivity).toBe('degraded');
    open();
    await vi.waitFor(() =>
      expect(head.store.getSnapshot()).toMatchObject({
        serverSequence: 7,
        connectivity: 'online',
      }),
    );
    expect(timer.live(10_000)).toHaveLength(0);
    await client.dispose();
  });

  it('re-arms the stall timer on each applied row', async () => {
    const doc = await openDoc();
    const rows = replayRows(
      twoEdits(doc).map((row, index) => ({
        bytes: row.bytes,
        inline: index === 0,
      })),
    );
    const healthy = replayServer(rows);
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const fetchPage = vi.fn(async (input: string, init?: RequestInit) => {
      if (/\/updates\/\d+/.test(new URL(input).pathname)) await gate;
      return healthy(input, init);
    });
    const timer = timerRecorder();
    const { client, head, socket } = await startConnected({
      doc,
      fetch: fetchPage as unknown as typeof fetch,
      setTimer: timer.setTimer,
    });
    socket.message({
      kind: 'headAdvanced',
      documentId,
      generation: 3,
      serverSeq: 7,
      stateHash: rows[1]!.stateHash,
    });
    const first = timer.live(10_000)[0]!;
    await vi.waitFor(() =>
      expect(head.store.getSnapshot().serverSequence).toBe(6),
    );
    expect(first.cancelled).toBe(true);
    expect(timer.live(10_000)).toHaveLength(1);
    first.fire();
    expect(head.store.getSnapshot().connectivity).toBe('online');
    timer.live(10_000)[0]!.fire();
    expect(head.store.getSnapshot().connectivity).toBe('degraded');
    open();
    await vi.waitFor(() =>
      expect(head.store.getSnapshot()).toMatchObject({
        serverSequence: 7,
        connectivity: 'online',
      }),
    );
    await client.dispose();
  });

  it('judges a local edit by its own transaction, never by cloning the document', async () => {
    const doc = await openDoc();
    const { client, socket } = await startConnected({ doc });
    vi.mocked(inspectRawWorkspaceUpdateProtection).mockClear();
    // On a large file the clone was a full encode and re-apply per edit.
    doc.ydoc.transact(() => doc.ydoc.getMap('meta').set('local', 1), doc);
    expect(
      socket.sent.filter((frame) => JSON.parse(frame).kind === 'update'),
    ).toHaveLength(1);
    expect(inspectRawWorkspaceUpdateProtection).not.toHaveBeenCalled();
    await client.dispose();
  });

  it('keeps sending local edits while degraded', async () => {
    const doc = await openDoc();
    const rows = twoEdits(doc);
    const timer = timerRecorder();
    const { client, head, socket } = await startConnected({
      doc,
      fetch: replayServer(rows, {
        gate: new Promise<void>(() => undefined),
      }) as unknown as typeof fetch,
      setTimer: timer.setTimer,
    });
    socket.message({
      kind: 'headAdvanced',
      documentId,
      generation: 3,
      serverSeq: 7,
      stateHash: rows[1]!.stateHash,
    });
    timer.live(10_000)[0]!.fire();
    expect(head.store.getSnapshot().connectivity).toBe('degraded');
    doc.ydoc.transact(() => doc.ydoc.getMap('meta').set('local', 1), doc);
    expect(
      socket.sent.filter((frame) => JSON.parse(frame).kind === 'update'),
    ).toHaveLength(1);
    await client.dispose();
  });

  it('does not report degraded for a socket that has since closed', async () => {
    const doc = await openDoc();
    const rows = twoEdits(doc);
    const timer = timerRecorder();
    const { client, head, socket } = await startConnected({
      doc,
      fetch: replayServer(rows, {
        gate: new Promise<void>(() => undefined),
      }) as unknown as typeof fetch,
      setTimer: timer.setTimer,
    });
    socket.message({
      kind: 'headAdvanced',
      documentId,
      generation: 3,
      serverSeq: 7,
      stateHash: rows[1]!.stateHash,
    });
    const stall = timer.live(10_000)[0]!;
    socket.serverClose();
    expect(stall.cancelled).toBe(true);
    stall.fire();
    expect(head.store.getSnapshot().connectivity).toBe('reconnecting');
    await client.dispose();
  });

  it('coalesces a hint that arrives during replay backoff into the pending retry', async () => {
    const doc = await openDoc();
    const rows = twoEdits(doc);
    const fetchPage = replayWithFailures(rows, [[503, 'page']]);
    const replay = backoffScheduler();
    const { client, head, socket } = await startConnected({
      doc,
      fetch: fetchPage as unknown as typeof fetch,
      replayRetryBackoff: { schedule: replay.schedule, reset: vi.fn() },
    });
    const advertise = (index: number) =>
      socket.message({
        kind: 'headAdvanced',
        documentId,
        generation: 3,
        serverSeq: rows[index]!.serverSeq,
        stateHash: rows[index]!.stateHash,
      });
    advertise(0);
    await vi.waitFor(() => expect(replay.pending()).toBe(1));
    advertise(1);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(replay.pending()).toBe(1);
    replay.fire();
    await vi.waitFor(() =>
      expect(head.store.getSnapshot().serverSequence).toBe(7),
    );
    expect(pageCalls(fetchPage)).toHaveLength(2);
    await client.dispose();
  });

  it.each(['close', 'dispose'] as const)(
    'cancels a pending replay retry on socket %s and never fetches again',
    async (ending) => {
      const doc = await openDoc();
      const rows = twoEdits(doc);
      const fetchPage = replayWithFailures(rows, [[503, 'page']]);
      const replay = backoffScheduler();
      const reconnect = backoffScheduler();
      const { client, head, socket } = await startConnected({
        doc,
        fetch: fetchPage as unknown as typeof fetch,
        scheduleReconnect: reconnect.schedule,
        replayRetryBackoff: { schedule: replay.schedule, reset: vi.fn() },
      });
      socket.message({
        kind: 'headAdvanced',
        documentId,
        generation: 3,
        serverSeq: 7,
        stateHash: rows[1]!.stateHash,
      });
      await vi.waitFor(() => expect(replay.pending()).toBe(1));
      if (ending === 'close') socket.serverClose();
      else await client.dispose();
      expect(replay.pending()).toBe(0);
      replay.fire();
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(fetchPage).toHaveBeenCalledTimes(1);
      expect(head.store.getSnapshot().serverSequence).toBe(5);
      if (ending === 'close') await client.dispose();
    },
  );

  it.each(['row', 'page'] as const)(
    'stops for document integrity on a server-reported %s integrity failure without retrying',
    async (scope) => {
      const doc = await openDoc();
      const rows = replayRows(
        twoEdits(doc).map((row) => ({ bytes: row.bytes, inline: false })),
      );
      const healthy = replayServer(rows);
      const fetchPage = vi.fn(async (input: string, init?: RequestInit) =>
        scope === 'page' || /\/updates\/\d+/.test(new URL(input).pathname)
          ? new Response(
              JSON.stringify({ error: 'DOCUMENT_UPDATE_INTEGRITY' }),
              { status: 500 },
            )
          : healthy(input, init),
      );
      const replay = backoffScheduler();
      const reconnect = backoffScheduler();
      const { client, head, socket } = await startConnected({
        doc,
        fetch: fetchPage as unknown as typeof fetch,
        scheduleReconnect: reconnect.schedule,
        replayRetryBackoff: { schedule: replay.schedule, reset: vi.fn() },
      });
      socket.message({
        kind: 'headAdvanced',
        documentId,
        generation: 3,
        serverSeq: 7,
        stateHash: rows[1]!.stateHash,
      });
      await vi.waitFor(() =>
        expect(head.store.getSnapshot()).toMatchObject({
          connectivity: 'failed',
          syncFailure: 'document-integrity',
        }),
      );
      expect(replay.pending()).toBe(0);
      expect(reconnect.pending()).toBe(0);
      expect(head.store.getSnapshot().serverSequence).toBe(5);
      await client.dispose();
    },
  );

  it('fails closed without naming document integrity when replayed bytes fail client verification', async () => {
    const doc = await openDoc();
    const rows = twoEdits(doc);
    const healthy = replayServer(rows);
    const fetchPage = vi.fn(async (input: string, init?: RequestInit) => {
      const response = await healthy(input, init);
      const page = (await response.json()) as {
        items: Array<{ updateHash: string }>;
      };
      page.items[0]!.updateHash = digest('f');
      return new Response(JSON.stringify(page));
    });
    const { client, head, socket } = await startConnected({
      doc,
      fetch: fetchPage as unknown as typeof fetch,
    });
    socket.message({
      kind: 'headAdvanced',
      documentId,
      generation: 3,
      serverSeq: 7,
      stateHash: rows[1]!.stateHash,
    });
    await vi.waitFor(() =>
      expect(head.store.getSnapshot()).toMatchObject({
        connectivity: 'failed',
        syncFailure: null,
      }),
    );
    await client.dispose();
  });

  it.each([
    [401, true],
    [403, false],
  ] as const)(
    'marks a %i replay page as revoked access',
    async (status, signedOut) => {
      const doc = await openDoc();
      const rows = twoEdits(doc);
      const revoked = vi.fn(async () => null);
      const { client, head, socket } = await startConnected({
        doc,
        fetch: replayServer(rows, {
          pageStatus: status,
        }) as unknown as typeof fetch,
        reauthorizeWebSocketProtocols: revoked,
      });
      socket.message({
        kind: 'headAdvanced',
        documentId,
        generation: 3,
        serverSeq: 7,
        stateHash: rows[1]!.stateHash,
      });
      await vi.waitFor(() =>
        expect(head.store.getSnapshot().connectivity).toBe('revoked'),
      );
      expect(head.store.getSnapshot().serverSequence).toBe(5);
      expect(revoked).toHaveBeenCalledTimes(signedOut ? 1 : 0);
      await client.dispose();
    },
  );

  it.each(['page-409', 'frame'] as const)(
    'fails closed when the head moved to a new generation (%s)',
    async (trigger) => {
      const doc = await openDoc();
      const rows = twoEdits(doc);
      const backoff = backoffScheduler();
      const { client, head, socket } = await startConnected({
        doc,
        fetch: replayServer(rows, {
          pageStatus: 409,
        }) as unknown as typeof fetch,
        scheduleReconnect: backoff.schedule,
      });
      socket.message({
        kind: 'headAdvanced',
        documentId,
        generation: trigger === 'frame' ? 4 : 3,
        serverSeq: 7,
        stateHash: rows[1]!.stateHash,
      });
      if (trigger === 'page-409') {
        await vi.waitFor(() => expect(backoff.pending()).toBe(1));
        backoff.fire();
      }
      socket.open();
      socket.message(accepted(doc, { generation: 4, currentServerSeq: 1 }));
      await vi.waitFor(() =>
        expect(head.store.getSnapshot().connectivity).toBe('failed'),
      );
      expect(head.store.getSnapshot()).toMatchObject({
        generation: 3,
        serverSequence: 5,
      });
      await client.dispose();
    },
  );

  it('holds pending local edits until a short missingUpdates handshake is reconciled', async () => {
    const doc = await openDoc();
    const rows = twoEdits(doc);
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const { client, head, socket } = await startConnected({
      doc,
      fetch: replayServer(rows, { gate }) as unknown as typeof fetch,
    });
    socket.serverClose();
    doc.ydoc.transact(() => doc.ydoc.getMap('meta').set('offline', 1), doc);
    const reconnect = client.retryConnection();
    socket.open();
    socket.message({
      kind: 'missingUpdates',
      access: 'editor',
      documentId,
      generation: 3,
      currentServerSeq: 7,
      stateHash: rows[1]!.stateHash,
      updates: [
        {
          documentId,
          generation: 3,
          updateId: rows[0]!.updateId,
          update: rows[0]!.update,
          serverSeq: 6,
          stateHash: rows[0]!.stateHash,
        },
      ],
    });
    await reconnect;
    expect(head.store.getSnapshot()).toMatchObject({
      serverSequence: 6,
      connectivity: 'online',
    });
    const updates = () =>
      socket.sent.filter((frame) => JSON.parse(frame).kind === 'update');
    expect(updates()).toHaveLength(0);
    open();
    await vi.waitFor(() =>
      expect(head.store.getSnapshot().serverSequence).toBe(7),
    );
    await vi.waitFor(() => expect(updates()).toHaveLength(1));
    await client.dispose();
  });
});

describe('realtime reconnect backoff', () => {
  function recordingTimer() {
    const delays: number[] = [];
    const callbacks: Array<() => void> = [];
    return {
      delays,
      callbacks,
      setTimer: (callback: () => void, delay: number) => {
        delays.push(delay);
        callbacks.push(callback);
        return () => undefined;
      },
    };
  }

  it('caps the retry ceiling, samples full jitter, and adds a clamped Retry-After floor', () => {
    const timer = recordingTimer();
    let draw = 1;
    const backoff = createReconnectBackoff({
      random: () => draw,
      setTimer: timer.setTimer,
    });
    for (let attempt = 0; attempt < 12; attempt++)
      backoff.schedule(() => undefined);
    expect(timer.delays).toEqual([
      250, 500, 1000, 2000, 4000, 8000, 16_000, 30_000, 30_000, 30_000, 30_000,
      30_000,
    ]);

    backoff.reset();
    for (const fraction of [0.1, 0.5, 0.9, 0.25]) {
      draw = fraction;
      backoff.schedule(() => undefined);
    }
    expect(timer.delays.slice(12)).toEqual([25, 250, 900, 500]);

    backoff.reset();
    draw = 0;
    backoff.schedule(() => undefined);
    backoff.schedule(() => undefined, 2000);
    draw = 1;
    backoff.schedule(() => undefined, 2000);
    backoff.schedule(() => undefined, 600_000);
    expect(timer.delays.slice(16)).toEqual([0, 2000, 3000, 62_000]);
  });

  it('waits at least Retry-After before retrying a replay in place', async () => {
    const doc = await openDoc();
    const rows = remoteRows(doc);
    const healthy = replayServer(rows);
    let failed = false;
    const fetchPage = vi.fn(async (input: string, init?: RequestInit) => {
      if (failed) return healthy(input, init);
      failed = true;
      return new Response(JSON.stringify({ error: 'DOCUMENT_REPLAY_BUSY' }), {
        status: 503,
        headers: { 'retry-after': '2' },
      });
    });
    for (const [draw, expected] of [
      [0, 2000],
      [1, 2250],
    ] as const) {
      failed = false;
      const timer = recordingTimer();
      const { client, socket } = await startConnected({
        doc,
        socket: new FakeSocket(),
        fetch: fetchPage as unknown as typeof fetch,
        replayRetryBackoff: createReconnectBackoff({
          random: () => draw,
          setTimer: timer.setTimer,
        }),
      });
      socket.message({
        kind: 'headAdvanced',
        documentId,
        generation: 3,
        serverSeq: 7,
        stateHash: rows[1]!.stateHash,
      });
      await vi.waitFor(() => expect(timer.delays).toEqual([expected]));
      await client.dispose();
    }
  });

  it('resets the reconnect backoff only after the connection stays settled for 10 s', async () => {
    const doc = await openDoc();
    const socket = new FakeSocket();
    const reconnect = recordingTimer();
    const timer = timerRecorder();
    const client = createWorkspaceRealtimeClient({
      document: doc,
      endpoint: 'wss://crystal.test/realtime/workspace',
      webSocketProtocols: ['crystal-workspace-v2', 'csrf-proof'],
      head: createWorkspaceHeadController(doc.id),
      webSocketFactory: () => socket,
      reconnectBackoff: createReconnectBackoff({
        random: () => 1,
        setTimer: reconnect.setTimer,
      }),
      setTimer: timer.setTimer,
    });
    const started = client.start();
    socket.open();
    socket.message(accepted(doc));
    await started;
    const drop = () => {
      socket.serverClose();
      reconnect.callbacks.shift()!();
      socket.open(); // opening alone must not reset the backoff
    };
    drop();
    drop();
    drop();
    expect(reconnect.delays).toEqual([250, 500, 1000]);
    // Accepted, then lost before the dwell: a flapping server keeps growing it.
    socket.message(accepted(doc));
    expect(timer.live(10_000)).toHaveLength(1);
    drop();
    expect(reconnect.delays).toEqual([250, 500, 1000, 2000]);
    expect(timer.live(10_000)).toHaveLength(0);
    // Accepted and still settled 10 s later: the next loss starts over.
    socket.message(accepted(doc));
    timer.live(10_000)[0]!.fire();
    socket.serverClose();
    expect(reconnect.delays).toEqual([250, 500, 1000, 2000, 250]);
    await client.dispose();
  });

  function handshakeClient(doc: WorkspaceDoc) {
    const socket = new FakeSocket();
    const head = createWorkspaceHeadController(doc.id);
    const reconnect = backoffScheduler();
    const timer = timerRecorder();
    const client = createWorkspaceRealtimeClient({
      document: doc,
      endpoint: 'wss://crystal.test/realtime/workspace',
      webSocketProtocols: ['crystal-workspace-v2', 'csrf-proof'],
      head,
      webSocketFactory: () => socket,
      scheduleReconnect: reconnect.schedule,
      setTimer: timer.setTimer,
    });
    const started = client.start().catch((error: unknown) => error);
    return { client, head, reconnect, socket, started, timer };
  }

  it('times out a socket that does not open within 20 s', async () => {
    const doc = await openDoc();
    const { client, head, reconnect, socket, started, timer } =
      handshakeClient(doc);
    expect(timer.live(20_000)).toHaveLength(1);
    expect(timer.live(120_000)).toHaveLength(0);
    timer.live(20_000)[0]!.fire();
    expect(socket.closeCalls).toEqual([[4408, 'workspace connect timeout']]);
    expect(head.store.getSnapshot().connectivity).toBe('offline');
    expect(reconnect.pending()).toBe(1);
    expect(await started).toBeInstanceOf(WorkspaceRealtimeProtocolError);
    expect(socket.listenerCount('open')).toBe(0);
    await client.dispose();
  });

  it('gives an opened socket 120 s, not 20 s, for its first frame', async () => {
    const doc = await openDoc();
    const { client, head, reconnect, socket, started, timer } =
      handshakeClient(doc);
    const connectTimer = timer.live(20_000)[0]!;
    socket.open();
    expect(connectTimer.cancelled).toBe(true);
    expect(timer.live(20_000)).toHaveLength(0);
    expect(timer.live(120_000)).toHaveLength(1);
    expect(socket.closeCalls).toEqual([]);
    timer.live(120_000)[0]!.fire();
    expect(socket.closeCalls).toEqual([[4408, 'workspace handshake timeout']]);
    expect(head.store.getSnapshot().connectivity).toBe('offline');
    expect(reconnect.pending()).toBe(1);
    expect(await started).toBeInstanceOf(WorkspaceRealtimeProtocolError);
    expect(socket.listenerCount('message')).toBe(0);
    await client.dispose();
  });

  it('does not time out a handshake once any valid frame arrived', async () => {
    const doc = await openDoc();
    const socket = new FakeSocket();
    const head = createWorkspaceHeadController(doc.id);
    const timer = timerRecorder();
    const client = createWorkspaceRealtimeClient({
      document: doc,
      endpoint: 'wss://crystal.test/realtime/workspace',
      webSocketProtocols: ['crystal-workspace-v2', 'csrf-proof'],
      head,
      webSocketFactory: () => socket,
      scheduleReconnect: () => () => undefined,
      fetch: (() =>
        new Promise<Response>(() => undefined)) as unknown as typeof fetch,
      setTimer: timer.setTimer,
    });
    void client.start().catch(() => undefined);
    socket.open();
    const handshake = timer.live(120_000)[0]!;
    socket.message({
      kind: 'snapshotPointer',
      documentId,
      access: 'viewer',
      generation: 3,
      currentServerSeq: 5,
      stateHash: digest('a'),
      snapshotUpdateDigest: digest('b'),
      stateVector: toBase64(Y.encodeStateVector(doc.ydoc)),
      digest: digest('b'),
      byteLength: 10,
      url: '/rpc/documents/document-1/snapshot',
    });
    expect(handshake.cancelled).toBe(true);
    handshake.fire();
    expect(socket.closeCalls).toEqual([]);
    expect(head.store.getSnapshot().connectivity).toBe('connecting');
    await client.dispose();
  });

  it('accepts a snapshot over 128 MiB that a server configured for it points at', async () => {
    const doc = await openDoc();
    const socket = new FakeSocket();
    const head = createWorkspaceHeadController(doc.id);
    const client = createWorkspaceRealtimeClient({
      document: doc,
      endpoint: 'wss://crystal.test/realtime/workspace',
      webSocketProtocols: ['crystal-workspace-v2', 'csrf-proof'],
      head,
      webSocketFactory: () => socket,
      scheduleReconnect: () => () => undefined,
      fetch: (() =>
        new Promise<Response>(() => undefined)) as unknown as typeof fetch,
    });
    void client.start().catch(() => undefined);
    socket.open();
    socket.message({
      kind: 'snapshotPointer',
      documentId,
      access: 'viewer',
      generation: 3,
      currentServerSeq: 5,
      stateHash: digest('a'),
      snapshotUpdateDigest: digest('b'),
      stateVector: toBase64(Y.encodeStateVector(doc.ydoc)),
      digest: digest('b'),
      // modern-100k on a development server with DOCUMENT_MAX_MIB=256.
      byteLength: 136 * 1024 * 1024,
      url: '/rpc/documents/document-1/snapshot',
    });
    expect(socket.closeCalls).toEqual([]);
    expect(head.store.getSnapshot().connectivity).toBe('connecting');
    await client.dispose();
  });

  function remoteRows(doc: WorkspaceDoc) {
    const { server, bytes: first } = remoteEdit(doc, (edit) =>
      edit.getMap('meta').set('split-a', 1),
    );
    const second = captureUpdate(server, () =>
      server.getMap('meta').set('split-b', 2),
    );
    server.destroy();
    return replayRows([{ bytes: first }, { bytes: second }]);
  }

  it('grows the replay retry delay while replay keeps failing, and resets it once reconciliation settles', async () => {
    const doc = await openDoc();
    const rows = remoteRows(doc);
    let replayStatus: number | undefined = 503;
    const healthy = replayServer(rows);
    const fetchPage = vi.fn(async (input: string, init?: RequestInit) =>
      replayStatus
        ? new Response(JSON.stringify({ error: 'UNAVAILABLE' }), {
            status: replayStatus,
          })
        : healthy(input, init),
    );
    const timer = recordingTimer();
    const reconnect = recordingTimer();
    const { client, head, socket, factory } = await startConnected({
      doc,
      fetch: fetchPage as unknown as typeof fetch,
      reconnectBackoff: createReconnectBackoff({
        random: () => 1,
        setTimer: reconnect.setTimer,
      }),
      replayRetryBackoff: createReconnectBackoff({
        random: () => 1,
        setTimer: timer.setTimer,
      }),
    });
    const advertise = () =>
      socket.message({
        kind: 'headAdvanced',
        documentId,
        generation: 3,
        serverSeq: 7,
        stateHash: rows[1]!.stateHash,
      });
    advertise();
    await vi.waitFor(() => expect(timer.delays).toEqual([250]));
    timer.callbacks.shift()!();
    await vi.waitFor(() => expect(timer.delays).toEqual([250, 500]));
    timer.callbacks.shift()!();
    await vi.waitFor(() => expect(timer.delays).toEqual([250, 500, 1000]));
    replayStatus = undefined;
    timer.callbacks.shift()!();
    await vi.waitFor(() =>
      expect(head.store.getSnapshot()).toMatchObject({
        serverSequence: 7,
        connectivity: 'online',
      }),
    );
    expect(reconnect.delays).toEqual([]);
    expect(factory).toHaveBeenCalledTimes(1);
    replayStatus = 503;
    socket.message({
      kind: 'headAdvanced',
      documentId,
      generation: 3,
      serverSeq: 8,
      stateHash: digest('e'),
    });
    await vi.waitFor(() => expect(timer.delays).toEqual([250, 500, 1000, 250]));
    await client.dispose();
  });

  it('keeps a staged upload in flight while replay retries in place', async () => {
    const doc = await openDoc();
    const rows = remoteRows(doc);
    const enqueueLargeUpdate = vi.fn(() => new Promise<never>(() => undefined));
    const replay = recordingTimer();
    const { client, socket, factory } = await startConnected({
      doc,
      enqueueLargeUpdate,
      fetch: replayServer(rows, { pageStatus: 503 }) as unknown as typeof fetch,
      replayRetryBackoff: createReconnectBackoff({
        random: () => 1,
        setTimer: replay.setTimer,
      }),
    });
    captureUpdate(doc.ydoc, () =>
      doc.ydoc.getMap('meta').set('large', new Uint8Array(1_500_001)),
    );
    expect(enqueueLargeUpdate).toHaveBeenCalledTimes(1);
    socket.message({
      kind: 'headAdvanced',
      documentId,
      generation: 3,
      serverSeq: 7,
      stateHash: rows[1]!.stateHash,
    });
    await vi.waitFor(() => expect(replay.delays).toEqual([250]));
    replay.callbacks.shift()!();
    await vi.waitFor(() => expect(replay.delays).toEqual([250, 500]));
    expect(socket.closeCalls).toEqual([]);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(enqueueLargeUpdate).toHaveBeenCalledTimes(1);
    await client.dispose();
  });
});

describe('reconnect cursor (workspace protocol v2)', () => {
  const hellos = (socket: FakeSocket) =>
    socket.sent
      .map((frame) => JSON.parse(frame))
      .filter((frame) => frame.kind === 'hello');
  const updates = (socket: FakeSocket) =>
    socket.sent
      .map((frame) => JSON.parse(frame))
      .filter((frame) => frame.kind === 'update');

  function missingRows(doc: WorkspaceDoc) {
    const { server, bytes: first } = remoteEdit(doc, (s) =>
      s.getMap('meta').set('missed-a', 1),
    );
    const second = captureUpdate(server, () =>
      server.getMap('meta').set('missed-b', 2),
    );
    server.destroy();
    return replayRows([{ bytes: first }, { bytes: second }]);
  }

  it('advertises its verified cursor on reconnect', async () => {
    const doc = await openDoc();
    const { client, socket } = await startConnected({ doc });
    socket.serverClose(1006);
    const reconnect = client.retryConnection();
    socket.open();
    expect(hellos(socket)[1]).toEqual({
      kind: 'hello',
      documentId,
      roomId: documentId,
      stateVector: toBase64(Y.encodeStateVector(doc.ydoc)),
      cursor: { generation: 3, serverSeq: 5, stateHash: digest('a') },
    });
    socket.message(accepted(doc));
    await reconnect;
    await client.dispose();
  });

  it('withholds the cursor while the cached-state diff is still owed', async () => {
    const doc = await openDoc();
    const server = new Y.Doc();
    Y.applyUpdate(server, Y.encodeStateAsUpdate(doc.ydoc));
    let release!: () => void;
    const ready = new Promise<void>((resolve) => {
      release = resolve;
    });
    const sockets = [new FakeSocket(), new FakeSocket()];
    let socketIndex = 0;
    const client = createWorkspaceRealtimeClient({
      document: doc,
      endpoint: 'wss://crystal.test/realtime/workspace',
      webSocketProtocols: ['crystal-workspace-v2', 'csrf-proof'],
      head: createWorkspaceHeadController(doc.id),
      webSocketFactory: () => sockets[socketIndex++]!,
      createUpdateId: () => 'owed-cached-diff',
      scheduleReconnect: () => () => undefined,
      waitForPendingUpdates: () => ready,
    });
    const started = client.start();
    sockets[0]!.open();
    sockets[0]!.message(accepted(doc));
    await started;
    // Made while outgoing is not ready: only the cached-state diff can carry it.
    doc.ydoc.getMap('meta').set('edit-before-ready', 'kept');
    release();
    await vi.waitFor(() => expect(socketIndex).toBe(2));
    sockets[1]!.open();
    expect(hellos(sockets[1]!)[0]).toMatchObject({ cursor: null });
    const serverSnapshot = Y.encodeStateAsUpdate(server);
    sockets[1]!.message(
      accepted(doc, {
        stateVector: toBase64(Y.encodeStateVector(server)),
        snapshotUpdateDigest: `sha256:${sha256(serverSnapshot)}`,
        sync: toBase64(
          Y.encodeStateAsUpdate(server, Y.encodeStateVector(doc.ydoc)),
        ),
      }),
    );
    await vi.waitFor(() => expect(updates(sockets[1]!)).toHaveLength(1));
    Y.applyUpdate(
      server,
      Uint8Array.from(Buffer.from(updates(sockets[1]!)[0].update, 'base64')),
    );
    expect(server.getMap('meta').get('edit-before-ready')).toBe('kept');
    server.destroy();
    await client.dispose();
  });

  it('adopts access from missingUpdates', async () => {
    const doc = await openDoc();
    const { client, head, socket } = await startConnected({ doc });
    socket.serverClose(1006);
    doc.ydoc.getMap('meta').set('pending-while-offline', true);
    const reconnect = client.retryConnection();
    socket.open();
    socket.message({
      kind: 'missingUpdates',
      access: 'viewer',
      documentId,
      generation: 3,
      currentServerSeq: 5,
      stateHash: digest('a'),
      updates: [],
    });
    await expect(reconnect).resolves.toBeUndefined();
    expect(updates(socket)).toHaveLength(0);
    expect(head.store.getSnapshot()).toMatchObject({
      serverSequence: 5,
      connectivity: 'online',
    });
    expect(socket.closeCalls.some(([code]) => code === 4400)).toBe(false);
    await client.dispose();
  });

  it('goes online and sends pending edits when the verified cursor is at the head', async () => {
    const doc = await openDoc();
    const { client, head, socket } = await startConnected({ doc });
    socket.serverClose(1006);
    doc.ydoc.getMap('meta').set('pending-at-head', true);
    const reconnect = client.retryConnection();
    socket.open();
    socket.message({
      kind: 'missingUpdates',
      access: 'editor',
      documentId,
      generation: 3,
      currentServerSeq: 5,
      stateHash: digest('a'),
      updates: [],
    });
    await reconnect;
    expect(head.store.getSnapshot()).toMatchObject({
      serverSequence: 5,
      connectivity: 'online',
    });
    expect(updates(socket)).toHaveLength(1);
    await client.dispose();
  });

  it('resumes a reconnect through HTTP replay, then sends pending edits', async () => {
    const doc = await openDoc();
    const rows = missingRows(doc);
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const fetcher = replayServer(rows, { gate });
    const { client, head, socket } = await startConnected({
      doc,
      fetch: fetcher as unknown as typeof fetch,
    });
    socket.serverClose(1006);
    doc.ydoc.getMap('meta').set('pending-x', 'x');
    const reconnect = client.retryConnection();
    socket.open();
    socket.message({
      kind: 'missingUpdates',
      access: 'editor',
      documentId,
      generation: 3,
      currentServerSeq: 7,
      stateHash: rows[1]!.stateHash,
      updates: [],
    });
    await reconnect;
    // Behind the verified head, the client is not live until the replay lands.
    expect(head.store.getSnapshot()).toMatchObject({
      serverSequence: 5,
      connectivity: 'reconnecting',
    });
    expect(updates(socket)).toHaveLength(0);
    open();
    await vi.waitFor(() =>
      expect(head.store.getSnapshot()).toMatchObject({
        serverSequence: 7,
        stateHash: rows[1]!.stateHash,
      }),
    );
    await vi.waitFor(() => expect(updates(socket)).toHaveLength(1));
    expect(
      new URL(pageCalls(fetcher)[0]![0]).searchParams.get('afterSeq'),
    ).toBe('5');
    expect(doc.ydoc.getMap('meta').get('missed-b')).toBe(2);
    await client.dispose();
  });

  it('treats 4426 as a retired protocol without reconnecting', async () => {
    const doc = await openDoc();
    const scheduleReconnect = vi.fn(() => () => undefined);
    const reauthorizeWebSocketProtocols = vi.fn(async () => null);
    const { client, head, socket } = await startConnected({
      doc,
      scheduleReconnect,
      reauthorizeWebSocketProtocols,
    });
    socket.serverClose(4426, 'workspace protocol retired');
    expect(head.store.getSnapshot()).toMatchObject({
      connectivity: 'failed',
      syncFailure: 'protocol-retired',
    });
    expect(scheduleReconnect).not.toHaveBeenCalled();
    expect(reauthorizeWebSocketProtocols).not.toHaveBeenCalled();
    await client.dispose();
  });

  it('hands a compact document to the host on 4426 "document format compact" instead of retiring', async () => {
    const doc = await openDoc();
    const scheduleReconnect = vi.fn(() => () => undefined);
    const onCompactDocument = vi.fn();
    const { client, head, socket } = await startConnected({
      doc,
      scheduleReconnect,
      onCompactDocument,
    });
    socket.serverClose(4426, 'document format compact');
    expect(onCompactDocument).toHaveBeenCalledOnce();
    expect(head.store.getSnapshot().connectivity).toBe('connecting');
    expect(head.store.getSnapshot().syncFailure).toBeNull();
    expect(scheduleReconnect).not.toHaveBeenCalled();
    await client.dispose();
  });

  it('stops without reconnecting when the server closes 4400 for a protocol violation', async () => {
    const doc = await openDoc();
    const scheduleReconnect = vi.fn(() => () => undefined);
    const { client, head, socket } = await startConnected({
      doc,
      scheduleReconnect,
    });
    socket.serverClose(4400, 'invalid realtime frame');
    expect(head.store.getSnapshot()).toMatchObject({
      connectivity: 'failed',
      syncFailure: null,
    });
    expect(scheduleReconnect).not.toHaveBeenCalled();
    await client.dispose();
  });

  it('rejects the start of a client the server closes 4400 at handshake', async () => {
    const doc = await openDoc();
    const socket = new FakeSocket();
    const scheduleReconnect = vi.fn(() => () => undefined);
    const client = createWorkspaceRealtimeClient({
      document: doc,
      endpoint: 'wss://crystal.test/realtime/workspace',
      webSocketProtocols: ['crystal-workspace-v2', 'csrf-proof'],
      head: createWorkspaceHeadController(doc.id),
      webSocketFactory: () => socket,
      scheduleReconnect,
    });
    const started = client.start();
    socket.open();
    socket.serverClose(4400, 'invalid realtime frame');
    await expect(started).rejects.toMatchObject({
      message: 'SERVER_REPORTED_PROTOCOL_VIOLATION',
    });
    expect(scheduleReconnect).not.toHaveBeenCalled();
    await client.dispose();
  });

  it('rejects the start of a client whose protocol is retired at handshake', async () => {
    const doc = await openDoc();
    const socket = new FakeSocket();
    const client = createWorkspaceRealtimeClient({
      document: doc,
      endpoint: 'wss://crystal.test/realtime/workspace',
      webSocketProtocols: ['crystal-workspace-v2', 'csrf-proof'],
      head: createWorkspaceHeadController(doc.id),
      webSocketFactory: () => socket,
      scheduleReconnect: () => () => undefined,
    });
    const started = client.start();
    socket.open();
    socket.serverClose(4426, 'workspace protocol retired');
    await expect(started).rejects.toMatchObject({
      message: 'WORKSPACE_PROTOCOL_RETIRED',
    });
    await client.dispose();
  });
});

describe("a writer's own staged row", () => {
  type Receipt = Readonly<{
    generation: number;
    updateId: string;
    serverSeq: number;
    stateHash: string;
  }>;

  async function stagedWriter(doc: WorkspaceDoc, fetcher = vi.fn()) {
    let settle!: (receipt: Receipt) => void;
    const enqueueLargeUpdate = vi.fn(
      () =>
        new Promise<Receipt>((resolve) => {
          settle = resolve;
        }),
    );
    const timer = timerRecorder();
    const connected = await startConnected({
      doc,
      enqueueLargeUpdate,
      fetch: fetcher as unknown as typeof fetch,
      setTimer: timer.setTimer,
    });
    const large = captureUpdate(doc.ydoc, () =>
      doc.ydoc.getMap('meta').set('large', new Uint8Array(1_500_001)),
    );
    expect(enqueueLargeUpdate).toHaveBeenCalledOnce();
    return {
      ...connected,
      large,
      timer,
      receipt: (receipt: Receipt) => settle(receipt),
    };
  }

  it('waits for its own receipt instead of downloading the row it wrote', async () => {
    const doc = await openDoc();
    const fetcher = vi.fn();
    const writer = await stagedWriter(doc, fetcher);
    const ownHash = nextStateHash(digest('a'), writer.large);
    // The commit publishes its hint before the receipt reaches the writer.
    writer.socket.message({
      kind: 'headAdvanced',
      documentId,
      generation: 3,
      serverSeq: 6,
      stateHash: ownHash,
    });
    await Promise.resolve();
    expect(fetcher).not.toHaveBeenCalled();
    writer.receipt({
      generation: 3,
      updateId: 'update-local-1',
      serverSeq: 6,
      stateHash: ownHash,
    });
    await vi.waitFor(() =>
      expect(writer.head.store.getSnapshot()).toMatchObject({
        serverSequence: 6,
        stateHash: ownHash,
        connectivity: 'online',
      }),
    );
    expect(fetcher).not.toHaveBeenCalled();
    await writer.client.dispose();
  });

  it("replays another writer's row immediately while its own upload is unacknowledged", async () => {
    const doc = await openDoc();
    const { server, bytes } = remoteEdit(doc, (s) =>
      s.getMap('meta').set('someone-else', 1),
    );
    server.destroy();
    const rows = replayRows([{ bytes }]);
    const fetcher = replayServer(rows);
    const writer = await stagedWriter(doc, fetcher);
    writer.socket.message({
      kind: 'headAdvanced',
      documentId,
      generation: 3,
      serverSeq: 6,
      stateHash: rows[0]!.stateHash,
    });
    await vi.waitFor(() =>
      expect(writer.head.store.getSnapshot().serverSequence).toBe(6),
    );
    // No timer had to fire: the foreign hint does not chain from the staged bytes.
    expect(writer.timer.timers.filter((timer) => timer.fired)).toEqual([]);
    expect(pageCalls(fetcher)).toHaveLength(1);
    expect(doc.ydoc.getMap('meta').get('someone-else')).toBe(1);
    await writer.client.dispose();
  });

  it('falls back to replaying its own row when the receipt never arrives', async () => {
    const doc = await openDoc();
    const rows: ReplayRow[] = [];
    const fetcher = vi.fn(async (input: string, init?: RequestInit) =>
      replayServer(rows)(input, init),
    );
    const writer = await stagedWriter(doc, fetcher);
    rows.push(
      ...replayRows([{ bytes: writer.large, updateId: 'update-local-1' }]),
    );
    writer.socket.message({
      kind: 'headAdvanced',
      documentId,
      generation: 3,
      serverSeq: 6,
      stateHash: rows[0]!.stateHash,
    });
    expect(fetcher).not.toHaveBeenCalled();
    // The replay-stall timer is the only safety net for a lost receipt.
    const [stall] = writer.timer.live(10_000);
    expect(stall).toBeDefined();
    stall!.fire();
    expect(writer.head.store.getSnapshot().connectivity).toBe('degraded');
    await vi.waitFor(() =>
      expect(writer.head.store.getSnapshot()).toMatchObject({
        serverSequence: 6,
        connectivity: 'online',
      }),
    );
    expect(pageCalls(fetcher as never)).toHaveLength(1);
    await writer.client.dispose();
  });

  it.each(['before', 'after'] as const)(
    'acknowledges its own edit in order while an agent keeps streaming rows that land in parts (receipt %s the later frames)',
    async (receiptArrives) => {
      const doc = await openDoc();
      const fetcher = vi.fn();
      const writer = await stagedWriter(doc, fetcher);
      const server = new Y.Doc();
      const agentRow = (key: string) =>
        captureUpdate(server, () =>
          server.getMap('meta').set(key, new Uint8Array(100_000).fill(7)),
        );
      const heads: number[] = [];
      const stop = writer.head.store.subscribe(() => {
        const sequence = writer.head.store.getSnapshot().serverSequence;
        if (sequence !== null && sequence !== heads.at(-1))
          heads.push(sequence);
      });
      let stateHash = digest('a');
      const agentFrame = (serverSeq: number) => {
        const bytes = agentRow(`agent-${serverSeq}`);
        stateHash = nextStateHash(stateHash, bytes);
        return {
          kind: 'headAdvanced',
          documentId,
          generation: 3,
          serverSeq,
          stateHash,
          updateId: `agent-${serverSeq}`,
          update: toBase64(bytes),
          author: { kind: 'agent', runId: 'run', onBehalfOf: 'someone-else' },
        };
      };
      try {
        writer.socket.message(agentFrame(6));
        // The receipt for the row sequenced right after it arrives mid-integration.
        await Promise.resolve();
        expect(writer.head.store.getSnapshot().serverSequence).toBe(5);
        const ownHash = nextStateHash(stateHash, writer.large);
        stateHash = ownHash;
        const receipt = () =>
          writer.receipt({
            generation: 3,
            updateId: 'update-local-1',
            serverSeq: 7,
            stateHash: ownHash,
          });
        if (receiptArrives === 'before') receipt();
        writer.socket.message({
          kind: 'headAdvanced',
          documentId,
          generation: 3,
          serverSeq: 7,
          stateHash: ownHash,
        });
        // The agent keeps writing: every later row lands in parts, back to back.
        for (let seq = 8; seq <= 14; seq += 1)
          writer.socket.message(agentFrame(seq));
        if (receiptArrives === 'after') receipt();
        await vi.waitFor(() =>
          expect(writer.head.store.getSnapshot().serverSequence).toBe(14),
        );
        // Strictly in sequence, the own row acknowledged from its receipt
        // right after the one row sequenced before it, with nothing replayed.
        expect(heads).toEqual([6, 7, 8, 9, 10, 11, 12, 13, 14]);
        expect(fetcher).not.toHaveBeenCalled();
        expect(doc.ydoc.getMap('meta').get('agent-14')).toBeInstanceOf(
          Uint8Array,
        );
      } finally {
        stop();
        server.destroy();
        await writer.client.dispose();
      }
    },
  );

  it("settles its own receipt after replaying another writer's row", async () => {
    const doc = await openDoc();
    const { server, bytes } = remoteEdit(doc, (s) =>
      s.getMap('meta').set('first-writer', 1),
    );
    server.destroy();
    const fetchRows: ReplayRow[] = [];
    const fetcher = vi.fn(async (input: string, init?: RequestInit) =>
      replayServer(fetchRows)(input, init),
    );
    const writer = await stagedWriter(doc, fetcher);
    const rows = replayRows([
      { bytes },
      { bytes: writer.large, updateId: 'update-local-1' },
    ]);
    fetchRows.push(...rows);
    writer.socket.message({
      kind: 'headAdvanced',
      documentId,
      generation: 3,
      serverSeq: 6,
      stateHash: rows[0]!.stateHash,
    });
    writer.receipt({
      generation: 3,
      updateId: 'update-local-1',
      serverSeq: 7,
      stateHash: rows[1]!.stateHash,
    });
    await vi.waitFor(() =>
      expect(writer.head.store.getSnapshot()).toMatchObject({
        serverSequence: 7,
        stateHash: rows[1]!.stateHash,
      }),
    );
    expect(doc.ydoc.getMap('meta').get('first-writer')).toBe(1);
    expect(pageCalls(fetcher as never)).toHaveLength(1);
    await writer.client.dispose();
  });
});

describe('state hash chain', () => {
  it('advances exactly as the server op log does', () => {
    // Same vector as the server's document-state-hash test.
    expect(
      chainStateHash(`sha256:${'0'.repeat(64)}`, `sha256:${'1'.repeat(64)}`),
    ).toBe(
      'sha256:8b881c467875aabc7317067539ae55c1f3c18c7606d23a1c35f4229a298161a9',
    );
  });
});

/**
 * The editor's socket over a REAL session, wired exactly as `ProductApp` wires it: protocols read
 * from the session, and a socket the server closed as unauthenticated handed back to it.
 */
describe('a session behind the realtime socket', () => {
  const PASSWORD = 'correct horse battery';
  const live: { invalidate(): void }[] = [];
  afterEach(() => {
    // Drops each session's pending refresh timer.
    for (const session of live.splice(0)) session.invalidate();
  });

  async function editorOpen(origin: 'native' | 'browser') {
    const server = createFakeAuthServer({ origin });
    server.addAccount('ada@example.com', PASSWORD);
    const keychain = createMemorySessionCarrier();
    const sessionCarrier =
      origin === 'native'
        ? () => keychain.carrier
        : () => ({ kind: 'cookie' as const });
    const session = createBrowserAuthSession({
      baseUrl: BASE_URL,
      fetch: server.fetch,
      sessionCarrier,
    });
    live.push(session);
    const api = createPasswordAuthApi({
      baseUrl: BASE_URL,
      fetch: server.fetch,
      sessionCarrier,
    });
    await session.bootstrap();
    const signedIn = await api.signIn({
      email: 'ada@example.com',
      password: PASSWORD,
    });
    if (!signedIn.ok) throw new Error(signedIn.code);
    await session.establish(signedIn.issued);

    const doc = await openDoc();
    const sockets: FakeSocket[] = [];
    const opened: (readonly string[])[] = [];
    const head = createWorkspaceHeadController(doc.id);
    const client = createWorkspaceRealtimeClient({
      document: doc,
      endpoint: 'wss://crystal.test/realtime/workspace',
      webSocketProtocols: session.requireRealtimeProtocols,
      reauthorizeWebSocketProtocols: session.reauthorizeRealtimeProtocols,
      head,
      webSocketFactory: (_endpoint, protocols) => {
        const socket = new FakeSocket();
        sockets.push(socket);
        opened.push(protocols);
        return socket;
      },
      scheduleReconnect: () => () => undefined,
    });
    const started = client.start();
    await vi.waitFor(() => expect(sockets).toHaveLength(1));
    sockets[0]!.open();
    sockets[0]!.message(accepted(doc));
    await started;
    const refreshes = () =>
      server.received.filter((entry) => entry.endsWith('/refresh')).length;
    return {
      server,
      keychain,
      session,
      client,
      head,
      sockets,
      opened,
      refreshes,
    };
  }

  it('refreshes a bearer session once and reconnects with the new token instead of signing out', async () => {
    const { server, session, client, head, sockets, opened, refreshes } =
      await editorOpen('native');
    const before = session.requireRequestAuthorization().credential;
    // The laptop slept past the access token's life; the server's recheck closes the socket.
    server.expireAccessTokens();

    sockets[0]!.serverClose(4401, 'unauthorized');

    await vi.waitFor(() => expect(sockets).toHaveLength(2));
    const after = session.requireRequestAuthorization().credential;
    expect(after).not.toBe(before);
    expect(opened[1]).toEqual(['crystal-workspace-bearer-v3', after]);
    expect(refreshes()).toBe(1);
    expect(session.getSnapshot().status).toBe('authenticated');
    expect(head.store.getSnapshot().connectivity).not.toBe('revoked');
    await client.dispose();
  });

  it('signs out and forgets the kept token when the refresh is refused', async () => {
    const { server, keychain, session, client, head, sockets } =
      await editorOpen('native');
    server.expireAccessTokens();
    await keychain.carrier.saveRefreshToken('refresh-revoked-elsewhere');

    sockets[0]!.serverClose(4401, 'unauthorized');

    await vi.waitFor(() =>
      expect(session.getSnapshot()).toEqual({ status: 'unauthenticated' }),
    );
    expect(keychain.stored()).toBeNull();
    expect(head.store.getSnapshot().connectivity).toBe('revoked');
    expect(sockets).toHaveLength(1);
    await client.dispose();
  });

  it('spends one refresh for a request and a socket rejected by the same expiry', async () => {
    const { server, session, client, sockets, refreshes } =
      await editorOpen('native');
    const rejected = session.requireRequestAuthorization();
    server.expireAccessTokens();

    sockets[0]!.serverClose(4401, 'unauthorized');
    const retried = await session.reauthorize(rejected);

    await vi.waitFor(() => expect(sockets).toHaveLength(2));
    expect(retried?.credential).toBe(
      session.requireRequestAuthorization().credential,
    );
    // A second refresh would have presented the token the first one spent: a replay, which the
    // server answers by revoking the whole family.
    expect(refreshes()).toBe(1);
    expect(server.liveSessionCount()).toBe(1);
    expect(session.getSnapshot().status).toBe('authenticated');
    await client.dispose();
  });

  it('treats a kick and a rejected hello for an unauthenticated session the same way as a 4401', async () => {
    for (const frame of [
      { kind: 'kicked', documentId, generation: 3, reason: 'unauthenticated' },
      { kind: 'rejected', reason: 'unauthenticated' },
    ]) {
      const { server, session, client, sockets, opened, refreshes } =
        await editorOpen('native');
      server.expireAccessTokens();

      sockets[0]!.message(frame);

      await vi.waitFor(() => expect(sockets).toHaveLength(2));
      expect(opened[1]).toEqual([
        'crystal-workspace-bearer-v3',
        session.requireRequestAuthorization().credential,
      ]);
      expect(refreshes()).toBe(1);
      expect(session.getSnapshot().status).toBe('authenticated');
      await client.dispose();
    }
  });

  it('ends a cookie session on an unauthenticated close, as before, without a refresh', async () => {
    const { session, client, head, sockets, refreshes } =
      await editorOpen('browser');

    sockets[0]!.serverClose(4401, 'unauthorized');

    await vi.waitFor(() =>
      expect(session.getSnapshot()).toEqual({ status: 'unauthenticated' }),
    );
    expect(refreshes()).toBe(0);
    expect(head.store.getSnapshot().connectivity).toBe('revoked');
    expect(sockets).toHaveLength(1);
    await client.dispose();
  });
});

it('freezes small local bytes before WebSocket send and settles only the verified chained acceptance', async () => {
  const doc = await openDoc();
  let finish!: () => void;
  const freeze = vi.fn<
    NonNullable<WorkspaceRealtimeClientOptions['freezeRealtimeUpdate']>
  >(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const acknowledge = vi.fn(async () => undefined);
  const { client, socket } = await startConnected({
    doc,
    freezeRealtimeUpdate: freeze,
    acknowledgeRealtimeUpdate: acknowledge,
  });
  doc.ydoc.getMap('meta').set('name', 'Small offline-safe edit');
  expect(freeze).toHaveBeenCalledOnce();
  expect(
    socket.sent
      .map((value) => JSON.parse(value))
      .filter((value) => value.kind === 'update'),
  ).toHaveLength(0);
  finish();
  await vi.waitFor(() =>
    expect(
      socket.sent
        .map((value) => JSON.parse(value))
        .filter((value) => value.kind === 'update'),
    ).toHaveLength(1),
  );
  const input = freeze.mock.calls[0]![0];
  socket.message({
    kind: 'updateAccepted',
    documentId,
    generation: 3,
    updateId: input.updateId,
    serverSeq: 6,
    stateHash: nextStateHash(digest('a'), input.bytes),
  });
  await vi.waitFor(() =>
    expect(acknowledge).toHaveBeenCalledWith(
      input,
      expect.objectContaining({
        updateId: input.updateId,
        generation: 3,
        serverSeq: 6,
      }),
    ),
  );
  await client.dispose();
});

it('freezes edits made before recovery readiness with their original IDs and sends them FIFO after reconnect', async () => {
  const doc = await openDoc();
  const baseline = accepted(doc);
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  const sockets = [new FakeSocket(), new FakeSocket()];
  let at = 0;
  let ordinal = 0;
  const freeze = vi.fn<
    NonNullable<WorkspaceRealtimeClientOptions['freezeRealtimeUpdate']>
  >(async () => undefined);
  const acknowledge = vi.fn(async () => undefined);
  const client = createWorkspaceRealtimeClient({
    document: doc,
    endpoint: 'wss://crystal.test/realtime/workspace',
    webSocketProtocols: ['crystal-workspace-v2', 'proof'],
    head: createWorkspaceHeadController(doc.id),
    webSocketFactory: () => sockets[at++]!,
    scheduleReconnect: () => () => undefined,
    waitForPendingUpdates: () => ready,
    freezeRealtimeUpdate: freeze,
    acknowledgeRealtimeUpdate: acknowledge,
    createUpdateId: () => `captured-${++ordinal}`,
  });
  const started = client.start();
  sockets[0]!.open();
  sockets[0]!.message(baseline);
  await started;
  doc.ydoc.getMap('meta').set('before-readiness', 'first');
  sockets[0]!.serverClose();
  doc.ydoc.getMap('meta').set('while-offline', 'second');
  expect(freeze).toHaveBeenCalledTimes(2);
  const inputs = freeze.mock.calls.map((call) => call[0]);
  expect(inputs).toMatchObject([
    { updateId: 'captured-1', generation: 3 },
    { updateId: 'captured-2', generation: 3 },
  ]);
  release();
  await vi.waitFor(() => expect(at).toBe(2));
  sockets[1]!.open();
  sockets[1]!.message(baseline);
  const sent = () =>
    sockets[1]!.sent
      .map((value) => JSON.parse(value))
      .filter((value) => value.kind === 'update');
  await vi.waitFor(() => expect(sent()).toHaveLength(1));
  expect(sent()[0]).toMatchObject({
    updateId: 'captured-1',
    update: toBase64(inputs[0]!.bytes),
  });
  const hash = nextStateHash(digest('a'), inputs[0]!.bytes);
  sockets[1]!.message({
    kind: 'updateAccepted',
    documentId,
    generation: 3,
    updateId: 'captured-1',
    serverSeq: 6,
    stateHash: hash,
  });
  await vi.waitFor(() => expect(sent()).toHaveLength(2));
  expect(sent()[1]).toMatchObject({
    updateId: 'captured-2',
    update: toBase64(inputs[1]!.bytes),
  });
  sockets[1]!.message({
    kind: 'updateAccepted',
    documentId,
    generation: 3,
    updateId: 'captured-2',
    serverSeq: 7,
    stateHash: nextStateHash(hash, inputs[1]!.bytes),
  });
  await vi.waitFor(() => expect(acknowledge).toHaveBeenCalledTimes(2));
  expect(freeze).toHaveBeenCalledTimes(2);
  await client.dispose();
});

describe('Task19 cached canonical deletion reopening', () => {
  it.each(['accepted', 'needsFullSnapshot', 'snapshotPointer'] as const)(
    'does not create a new publication for already-canonical cached deletes through %s bootstrap',
    async (mode) => {
      const doc = await openDoc();
      const server = new Y.Doc();
      const insertion = captureUpdate(doc.ydoc, () =>
        doc.ydoc.getMap('meta').set('already-deleted', 'canonical'),
      );
      Y.applyUpdate(server, Y.encodeStateAsUpdate(doc.ydoc));
      const deletion = captureUpdate(doc.ydoc, () =>
        doc.ydoc.getMap('meta').delete('already-deleted'),
      );
      Y.applyUpdate(server, deletion);
      const cached = Y.encodeStateAsUpdate(doc.ydoc);
      const serverBytes = Y.encodeStateAsUpdate(server);
      expect(cached).toEqual(serverBytes);
      expect(insertion.length).toBeGreaterThan(0);
      const missing = Y.encodeStateAsUpdate(
        doc.ydoc,
        Y.encodeStateVector(server),
      );
      expect(Y.decodeUpdate(missing).structs).toEqual([]);
      expect(Y.decodeUpdate(missing).ds.clients.size).toBeGreaterThan(0);
      const socket = new FakeSocket(),
        head = createWorkspaceHeadController(doc.id),
        makeId = vi.fn(() => 'unnecessary-reopen-publication');
      const client = createWorkspaceRealtimeClient({
        document: doc,
        endpoint: 'wss://owned.test',
        webSocketProtocols: ['proof'],
        head,
        webSocketFactory: () => socket,
        createUpdateId: makeId,
        scheduleReconnect: () => () => undefined,
        fetch: async () => new Response(serverBytes.slice()),
      });
      try {
        const started = client.start();
        socket.open();
        const proof = {
          documentId: doc.id,
          generation: 3,
          currentServerSeq: 5,
          stateHash: digest('a'),
          snapshotUpdateDigest: `sha256:${sha256(serverBytes)}`,
          stateVector: toBase64(Y.encodeStateVector(server)),
        };
        if (mode === 'accepted')
          socket.message({
            ...proof,
            kind: mode,
            access: 'editor',
            sync: toBase64(serverBytes),
          });
        else if (mode === 'needsFullSnapshot')
          socket.message({
            ...proof,
            kind: mode,
            snapshot: toBase64(serverBytes),
          });
        else
          socket.message({
            ...proof,
            kind: mode,
            access: 'editor',
            digest: proof.snapshotUpdateDigest,
            byteLength: serverBytes.byteLength,
            url: `/rpc/documents/${doc.id}/snapshot`,
          });
        await started;
        if (mode === 'needsFullSnapshot')
          socket.message({
            ...proof,
            kind: 'accepted',
            access: 'editor',
            sync: toBase64(serverBytes),
          });
        expect(doc.captureSnapshot().update).toEqual(cached);
        expect(head.store.getSnapshot()).toMatchObject({
          serverSequence: 5,
          stateHash: digest('a'),
        });
        expect(
          socket.sent
            .map((value) => JSON.parse(value))
            .filter((frame) => frame.kind === 'update'),
        ).toEqual([]);
        expect(makeId).not.toHaveBeenCalled();
      } finally {
        await client.dispose();
        server.destroy();
      }
    },
  );
  it.each(['only-unconfirmed', 'known-and-unconfirmed'] as const)(
    'retains and sends exact %s cached deletion bytes even with the same server state vector',
    async (mode) => {
      const doc = await openDoc();
      const server = new Y.Doc();
      doc.ydoc.getMap('meta').set('known', 'known');
      doc.ydoc.getMap('meta').set('pending-delete', 'retained');
      Y.applyUpdate(server, Y.encodeStateAsUpdate(doc.ydoc));
      if (mode === 'known-and-unconfirmed') {
        const known = captureUpdate(doc.ydoc, () =>
          doc.ydoc.getMap('meta').delete('known'),
        );
        Y.applyUpdate(server, known);
      }
      captureUpdate(doc.ydoc, () =>
        doc.ydoc.getMap('meta').delete('pending-delete'),
      );
      expect(Y.encodeStateVector(doc.ydoc)).toEqual(
        Y.encodeStateVector(server),
      );
      const cached = Y.encodeStateAsUpdate(doc.ydoc),
        missing = Y.encodeStateAsUpdate(doc.ydoc, Y.encodeStateVector(server));
      const serverBytes = Y.encodeStateAsUpdate(server);
      const socket = new FakeSocket(),
        head = createWorkspaceHeadController(doc.id);
      const frozen: Uint8Array[] = [];
      const client = createWorkspaceRealtimeClient({
        document: doc,
        endpoint: 'wss://owned.test',
        webSocketProtocols: ['proof'],
        head,
        webSocketFactory: () => socket,
        createUpdateId: () => 'real-unconfirmed-delete',
        scheduleReconnect: () => () => undefined,
        freezeRealtimeUpdate: async (update) => {
          frozen.push(update.bytes.slice());
        },
      });
      try {
        const started = client.start();
        socket.open();
        socket.message(
          accepted(doc, {
            stateVector: toBase64(Y.encodeStateVector(server)),
            snapshotUpdateDigest: `sha256:${sha256(serverBytes)}`,
            sync: toBase64(serverBytes),
          }),
        );
        await started;
        await vi.waitFor(() =>
          expect(
            socket.sent
              .map((value) => JSON.parse(value))
              .filter((frame) => frame.kind === 'update'),
          ).toHaveLength(1),
        );
        const frame = socket.sent
          .map((value) => JSON.parse(value))
          .find((frame) => frame.kind === 'update');
        const actual = Uint8Array.from(Buffer.from(frame.update, 'base64'));
        expect(actual).toEqual(missing);
        expect(frozen).toEqual([missing]);
        expect(frame.updateId).toBe('real-unconfirmed-delete');
        expect(doc.captureSnapshot().update).toEqual(cached);
        expect(server.getMap('meta').get('pending-delete')).toBe('retained');
        Y.applyUpdate(server, actual);
        expect(server.getMap('meta').has('pending-delete')).toBe(false);
      } finally {
        await client.dispose();
        server.destroy();
      }
    },
  );
});

describe('Task19 cached deletion conservative controls', () => {
  it.each(['gap', 'novel-struct'] as const)(
    'sends the ENTIRE original cached %s diff rather than dropping or rewriting any range',
    async (mode) => {
      const doc = await openDoc(),
        server = new Y.Doc();
      const values = new Y.Array<string>();
      doc.ydoc.getMap('meta').set('cached-delete-control', values);
      values.insert(0, ['a', 'b', 'c', 'd', 'e']);
      const serverValues = () => {
        const value = server.getMap('meta').get('cached-delete-control');
        if (!(value instanceof Y.Array))
          throw new Error('Actual meta array was not hydrated');
        return value;
      };
      Y.applyUpdate(server, Y.encodeStateAsUpdate(doc.ydoc));
      if (mode === 'gap') {
        serverValues().delete(0, 1);
        serverValues().delete(3, 1);
        values.delete(0, 5);
      } else {
        const known = captureUpdate(doc.ydoc, () => values.delete(0, 1));
        Y.applyUpdate(server, known);
        doc.ydoc.getMap('meta').set('novel-cached-struct', 'preserve');
      }
      const original = doc.captureSnapshot().update,
        missing = Y.encodeStateAsUpdate(doc.ydoc, Y.encodeStateVector(server)),
        serverBytes = Y.encodeStateAsUpdate(server);
      if (mode === 'gap') {
        expect(Y.decodeUpdate(missing).structs).toEqual([]);
        expect(
          [...Y.decodeUpdate(serverBytes).ds.clients.values()].flat(),
        ).toHaveLength(2);
      } else expect(Y.decodeUpdate(missing).structs.length).toBeGreaterThan(0);
      const socket = new FakeSocket(),
        head = createWorkspaceHeadController(doc.id),
        frozen: Uint8Array[] = [];
      const client = createWorkspaceRealtimeClient({
        document: doc,
        endpoint: 'wss://owned.test',
        webSocketProtocols: ['proof'],
        head,
        webSocketFactory: () => socket,
        createUpdateId: () => `original-${mode}`,
        scheduleReconnect: () => () => undefined,
        freezeRealtimeUpdate: async (update) => {
          frozen.push(update.bytes.slice());
        },
      });
      try {
        const started = client.start();
        socket.open();
        socket.message(
          accepted(doc, {
            stateVector: toBase64(Y.encodeStateVector(server)),
            snapshotUpdateDigest: `sha256:${sha256(serverBytes)}`,
            sync: toBase64(serverBytes),
          }),
        );
        await started;
        await vi.waitFor(() =>
          expect(
            socket.sent
              .map((value) => JSON.parse(value))
              .filter((frame) => frame.kind === 'update'),
          ).toHaveLength(1),
        );
        const frame = socket.sent
            .map((value) => JSON.parse(value))
            .find((frame) => frame.kind === 'update'),
          actual = Uint8Array.from(Buffer.from(frame.update, 'base64'));
        expect(actual).toEqual(missing);
        expect(frozen).toEqual([missing]);
        expect(doc.captureSnapshot().update).toEqual(original);
        Y.applyUpdate(server, actual);
        if (mode === 'gap') expect(serverValues().toArray()).toEqual([]);
        else
          expect(server.getMap('meta').get('novel-cached-struct')).toBe(
            'preserve',
          );
      } finally {
        await client.dispose();
        server.destroy();
      }
    },
  );
  it('known cached suppression does not suppress a genuinely NEW live deletion after bootstrap', async () => {
    const doc = await openDoc(),
      server = new Y.Doc();
    doc.ydoc.getMap('meta').set('known', 'old');
    doc.ydoc.getMap('meta').set('live', 'retained');
    Y.applyUpdate(server, Y.encodeStateAsUpdate(doc.ydoc));
    const known = captureUpdate(doc.ydoc, () =>
      doc.ydoc.getMap('meta').delete('known'),
    );
    Y.applyUpdate(server, known);
    const bytes = Y.encodeStateAsUpdate(server),
      socket = new FakeSocket(),
      head = createWorkspaceHeadController(doc.id),
      makeId = vi.fn(() => 'new-live-deletion');
    const client = createWorkspaceRealtimeClient({
      document: doc,
      endpoint: 'wss://owned.test',
      webSocketProtocols: ['proof'],
      head,
      webSocketFactory: () => socket,
      createUpdateId: makeId,
      scheduleReconnect: () => () => undefined,
    });
    try {
      const started = client.start();
      socket.open();
      socket.message(
        accepted(doc, {
          sync: toBase64(bytes),
          stateVector: toBase64(Y.encodeStateVector(server)),
          snapshotUpdateDigest: `sha256:${sha256(bytes)}`,
        }),
      );
      await started;
      expect(makeId).not.toHaveBeenCalled();
      const live = captureUpdate(doc.ydoc, () =>
        doc.ydoc.getMap('meta').delete('live'),
      );
      await vi.waitFor(() =>
        expect(
          socket.sent
            .map((value) => JSON.parse(value))
            .filter((frame) => frame.kind === 'update'),
        ).toHaveLength(1),
      );
      const frame = socket.sent
        .map((value) => JSON.parse(value))
        .find((frame) => frame.kind === 'update');
      expect(Uint8Array.from(Buffer.from(frame.update, 'base64'))).toEqual(
        live,
      );
      expect(frame.updateId).toBe('new-live-deletion');
      Y.applyUpdate(server, live);
      expect(server.getMap('meta').has('live')).toBe(false);
    } finally {
      await client.dispose();
      server.destroy();
    }
  });
  it.each(['known', 'unconfirmed'] as const)(
    'viewer %s cached deletion never publishes or invents an accepted head',
    async (mode) => {
      const doc = await openDoc(),
        server = new Y.Doc();
      doc.ydoc.getMap('meta').set('remove', 'retained');
      Y.applyUpdate(server, Y.encodeStateAsUpdate(doc.ydoc));
      const deletion = captureUpdate(doc.ydoc, () =>
        doc.ydoc.getMap('meta').delete('remove'),
      );
      if (mode === 'known') Y.applyUpdate(server, deletion);
      const original = doc.captureSnapshot().update,
        bytes = Y.encodeStateAsUpdate(server),
        socket = new FakeSocket(),
        head = createWorkspaceHeadController(doc.id);
      const client = createWorkspaceRealtimeClient({
        document: doc,
        endpoint: 'wss://owned.test',
        webSocketProtocols: ['proof'],
        head,
        webSocketFactory: () => socket,
        scheduleReconnect: () => () => undefined,
      });
      try {
        const started = client.start();
        socket.open();
        socket.message(
          accepted(doc, {
            access: 'viewer',
            sync: toBase64(bytes),
            stateVector: toBase64(Y.encodeStateVector(server)),
            snapshotUpdateDigest: `sha256:${sha256(bytes)}`,
          }),
        );
        await started;
        expect(
          socket.sent
            .map((value) => JSON.parse(value))
            .filter((frame) => frame.kind === 'update'),
        ).toEqual([]);
        expect(head.store.getSnapshot()).toMatchObject({
          serverSequence: 5,
          stateHash: digest('a'),
        });
        expect(doc.captureSnapshot().update).toEqual(original);
        expect(server.getMap('meta').has('remove')).toBe(
          mode === 'unconfirmed',
        );
      } finally {
        await client.dispose();
        server.destroy();
      }
    },
  );
});

describe('negotiated collaboration beside canonical document sync', () => {
  it('receives v3 roster frames without failing strict durable frame parsing and publishes view state', async () => {
    const doc = await openDoc();
    const { client, socket, head } = await startConnected({
      doc,
      webSocketProtocols: ['crystal-workspace-v3', 'csrf-proof'],
    });
    const collaboration = getWorkspaceCollaboration(doc);
    socket.message({
      kind: 'collaboration',
      version: 1,
      event: 'snapshot',
      documentId,
      epoch: 'room',
      clock: 1,
      selfConnectionId: 'self',
      participants: [
        {
          connectionId: 'peer',
          userId: 'other',
          state: {
            seq: 1,
            views: [
              {
                viewId: 'remote',
                pageId: doc.getPages()[0]!.id,
                cursor: { x: 10, y: 20 },
                selectedNodeIds: [],
                activity: 'active',
              },
            ],
          },
        },
      ],
    });
    expect(collaboration.getSnapshot()).toHaveLength(1);
    expect(head.store.getSnapshot().connectivity).toBe('online');
    collaboration.getView('main').publishLocalViewState({
      pageId: doc.getPages()[0]!.id,
      cursor: { x: 3, y: 4 },
      selectedNodeIds: [],
    });
    await vi.waitFor(() =>
      expect(
        socket.sent
          .map((raw) => JSON.parse(raw))
          .some(
            (frame) =>
              frame.kind === 'collaboration' &&
              frame.state?.views[0]?.cursor?.x === 3,
          ),
      ).toBe(true),
    );
    await client.dispose();
  });

  it('does not associate unrelated writes with an active preview', async () => {
    const doc = await openDoc();
    const { client, socket } = await startConnected({
      doc,
      webSocketProtocols: ['crystal-workspace-v3', 'csrf-proof'],
    });
    const view = getWorkspaceCollaboration(doc).getView('main');
    view.publishLocalViewState({
      pageId: doc.getPages()[0]!.id,
      cursor: null,
      selectedNodeIds: [],
    });
    view.setLocalPresence({
      gestureId: 'active',
      kind: 'drag',
      nodeIds: [],
      overrides: new Map(),
    });
    doc.ydoc.transact(
      () => doc.ydoc.getMap('meta').set('unrelated', true),
      doc,
    );
    const update = socket.sent
      .map((raw) => JSON.parse(raw))
      .find((frame) => frame.kind === 'update');
    expect(update).toBeDefined();
    expect(update.gesture).toBeUndefined();
    await client.dispose();
  });

  it('finishes a multi-update authored gesture only after the last immutable update is accepted', async () => {
    const doc = await openDoc();
    const { client, socket } = await startConnected({
      doc,
      webSocketProtocols: ['crystal-workspace-v3', 'csrf-proof'],
    });
    const owner = getWorkspaceCollaboration(doc),
      view = owner.getView('main');
    socket.message({
      kind: 'collaboration',
      version: 1,
      event: 'snapshot',
      documentId,
      epoch: 'room',
      clock: 1,
      selfConnectionId: 'self',
      participants: [],
    });
    view.publishLocalViewState({
      pageId: doc.getPages()[0]!.id,
      cursor: null,
      selectedNodeIds: [],
    });
    view.setLocalPresence({
      gestureId: 'authored',
      kind: 'drag',
      nodeIds: [],
      overrides: new Map(),
    });
    const end = view.beginAuthoredCommit('authored');
    doc.ydoc.transact(() => doc.ydoc.getMap('meta').set('part-one', true), doc);
    doc.ydoc.transact(() => doc.ydoc.getMap('meta').set('part-two', true), doc);
    end();
    view.setLocalPresence(null);
    const updates = () =>
      socket.sent
        .map((raw) => JSON.parse(raw))
        .filter((frame) => frame.kind === 'update');
    const first = updates()[0];
    expect(first.gesture).toEqual({ viewId: 'main', gestureId: 'authored' });
    const firstHash = nextStateHash(
      digest('a'),
      new Uint8Array(Buffer.from(first.update, 'base64')),
    );
    socket.message({
      kind: 'updateAccepted',
      documentId,
      generation: 3,
      updateId: first.updateId,
      serverSeq: 6,
      stateHash: firstHash,
    });
    expect(
      socket.sent
        .map((raw) => JSON.parse(raw))
        .some((frame) => frame.event === 'finish'),
    ).toBe(false);
    const second = updates()[1];
    expect(second.gesture).toEqual({ viewId: 'main', gestureId: 'authored' });
    const secondHash = nextStateHash(
      firstHash,
      new Uint8Array(Buffer.from(second.update, 'base64')),
    );
    socket.message({
      kind: 'updateAccepted',
      documentId,
      generation: 3,
      updateId: second.updateId,
      serverSeq: 7,
      stateHash: secondHash,
    });
    await vi.waitFor(() =>
      expect(
        socket.sent
          .map((raw) => JSON.parse(raw))
          .find((frame) => frame.event === 'finish'),
      ).toMatchObject({
        updateId: second.updateId,
        serverSeq: 7,
        viewId: 'main',
        gestureId: 'authored',
      }),
    );
    await client.dispose();
  });
  it.each([0, 128 * 1024])(
    'finishes queued A after B begins on another page, even with %i buffered bytes',
    async (bufferedAmount) => {
      const doc = await openDoc();
      const { client, socket } = await startConnected({
        doc,
        webSocketProtocols: ['crystal-workspace-v3', 'csrf-proof'],
      });
      const owner = getWorkspaceCollaboration(doc),
        view = owner.getView('main');
      socket.message({
        kind: 'collaboration',
        version: 1,
        event: 'snapshot',
        documentId,
        epoch: 'room',
        clock: 1,
        selfConnectionId: 'self',
        participants: [],
      });
      doc.ydoc.transact(
        () => doc.ydoc.getMap('meta').set('previous', true),
        doc,
      );
      view.publishLocalViewState({
        pageId: doc.getPages()[0]!.id,
        cursor: null,
        selectedNodeIds: [],
      });
      view.setLocalPresence({
        gestureId: 'A',
        kind: 'drag',
        nodeIds: [],
        overrides: new Map(),
      });
      const end = view.beginAuthoredCommit('A');
      doc.ydoc.transact(() => doc.ydoc.getMap('meta').set('A', true), doc);
      end();
      view.setLocalPresence(null);
      view.publishLocalViewState({
        pageId: 'another-page',
        cursor: null,
        selectedNodeIds: [],
      });
      view.setLocalPresence({
        gestureId: 'B',
        kind: 'drag',
        nodeIds: [],
        overrides: new Map(),
      });
      expect(
        owner.getLocalState().views[0]?.pendingGestures?.[0]?.gesture.id,
      ).toBe('A');
      const updates = () =>
        socket.sent
          .map((raw) => JSON.parse(raw))
          .filter((frame) => frame.kind === 'update');
      const first = updates()[0];
      const firstHash = nextStateHash(
        digest('a'),
        new Uint8Array(Buffer.from(first.update, 'base64')),
      );
      socket.bufferedAmount = bufferedAmount;
      socket.message({
        kind: 'updateAccepted',
        documentId,
        generation: 3,
        updateId: first.updateId,
        serverSeq: 6,
        stateHash: firstHash,
      });
      await vi.waitFor(() => expect(updates()).toHaveLength(2));
      const second = updates()[1];
      if (bufferedAmount === 0)
        expect(second.gesture).toEqual({ viewId: 'main', gestureId: 'A' });
      else expect(second.gesture).toBeUndefined();
      const secondHash = nextStateHash(
        firstHash,
        new Uint8Array(Buffer.from(second.update, 'base64')),
      );
      socket.message({
        kind: 'updateAccepted',
        documentId,
        generation: 3,
        updateId: second.updateId,
        serverSeq: 7,
        stateHash: secondHash,
      });
      await vi.waitFor(() =>
        expect(
          socket.sent
            .map((raw) => JSON.parse(raw))
            .filter((frame) => frame.event === 'finish'),
        ).toMatchObject([
          {
            gestureId: 'A',
            updateId: second.updateId,
            serverSeq: 7,
            stateHash: secondHash,
          },
        ]),
      );
      expect(owner.getLocalState().views[0]?.gesture?.id).toBe('B');
      expect(owner.getLocalState().views[0]?.pendingGestures).toBeUndefined();
      await client.dispose();
    },
  );
});

it('holds a local update until the images queued before it are published', async () => {
  const doc = await openDoc();
  let publish!: () => void;
  const published = new Promise<void>((resolve) => (publish = resolve));
  const whenImagesPublished = vi.fn(() => published);
  const { client, socket } = await startConnected({ doc, whenImagesPublished });
  doc.ydoc.getMap('meta').set('image-ref', 'f'.repeat(64));
  await new Promise((resolve) => setTimeout(resolve, 20));
  const updates = () =>
    socket.sent
      .map((value) => JSON.parse(value))
      .filter((frame) => frame.kind === 'update');
  expect(whenImagesPublished).toHaveBeenCalledTimes(1);
  expect(updates()).toEqual([]);
  publish();
  await vi.waitFor(() => expect(updates()).toHaveLength(1));
  await client.dispose();
});

describe('recovering from an update refused for history the server lacks', () => {
  const frames = (socket: FakeSocket, kind: string) =>
    socket.sent
      .map((frame) => JSON.parse(frame))
      .filter((frame) => frame.kind === kind);
  const bytesOf = (frame: { update: string }) =>
    Uint8Array.from(Buffer.from(frame.update, 'base64'));
  /** A bootstrap describing exactly what `server` holds. */
  const fromServer = (doc: WorkspaceDoc, server: Y.Doc) => {
    const snapshot = Y.encodeStateAsUpdate(server);
    return accepted(doc, {
      stateVector: toBase64(Y.encodeStateVector(server)),
      snapshotUpdateDigest: `sha256:${sha256(snapshot)}`,
      sync: toBase64(
        Y.encodeStateAsUpdate(server, Y.encodeStateVector(doc.ydoc)),
      ),
    });
  };
  const serverCopy = (doc: WorkspaceDoc) => {
    const server = new Y.Doc();
    Y.applyUpdate(server, Y.encodeStateAsUpdate(doc.ydoc));
    return server;
  };
  function client(
    doc: WorkspaceDoc,
    options: Partial<WorkspaceRealtimeClientOptions> = {},
  ) {
    const sockets: FakeSocket[] = [];
    const head = createWorkspaceHeadController(doc.id);
    let ordinal = 0;
    const realtime = createWorkspaceRealtimeClient({
      document: doc,
      endpoint: 'wss://crystal.test/realtime/workspace',
      webSocketProtocols: ['crystal-workspace-v2', 'proof'],
      head,
      webSocketFactory: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
      createUpdateId: () => `local-${++ordinal}`,
      scheduleReconnect: () => () => undefined,
      ...options,
    });
    return { realtime, sockets, head };
  }
  const refusedForHistory = () =>
    new DocumentUpdateRejectedError('server', 'UPDATE_REJECTED');

  it('sends what the live document holds beyond the server instead of waiting on a queue that cannot drain', async () => {
    const doc = await openDoc();
    const server = serverCopy(doc);
    // Written in an earlier session and never delivered.
    doc.ydoc.getMap('meta').set('prerequisite', 'kept');
    let refuse!: (error: unknown) => void;
    const ready = new Promise<void>((_resolve, reject) => {
      refuse = reject;
    });
    const freeze = vi.fn<
      NonNullable<WorkspaceRealtimeClientOptions['freezeRealtimeUpdate']>
    >(async () => undefined);
    const acknowledge = vi.fn(async () => undefined);
    const { realtime, sockets, head } = client(doc, {
      waitForPendingUpdates: () => ready,
      freezeRealtimeUpdate: freeze,
      acknowledgeRealtimeUpdate: acknowledge,
    });
    const started = realtime.start();
    sockets[0]!.open();
    sockets[0]!.message(fromServer(doc, server));
    await started;
    doc.ydoc.getMap('meta').set('while-stuck', 'also kept');
    expect(frames(sockets[0]!, 'update')).toEqual([]);

    // The queue's head was refused: it builds on the prerequisite.
    refuse(refusedForHistory());
    await vi.waitFor(() => expect(sockets).toHaveLength(2));
    sockets[1]!.open();
    expect(frames(sockets[1]!, 'hello')[0]).toMatchObject({ cursor: null });
    sockets[1]!.message(fromServer(doc, server));
    await vi.waitFor(() =>
      expect(frames(sockets[1]!, 'update')).toHaveLength(1),
    );
    const catchUp = frames(sockets[1]!, 'update')[0];
    const frozen = freeze.mock.calls
      .map(([input]) => input)
      .find((input) => input.updateId === catchUp.updateId)!;
    expect(frozen.catchUp?.stateVector).toEqual(Y.encodeStateVector(doc.ydoc));
    Y.applyUpdate(server, bytesOf(catchUp));
    expect(server.getMap('meta').toJSON()).toMatchObject({
      prerequisite: 'kept',
      'while-stuck': 'also kept',
    });

    sockets[1]!.message({
      kind: 'updateAccepted',
      documentId,
      generation: 3,
      updateId: catchUp.updateId,
      serverSeq: 6,
      stateHash: nextStateHash(digest('a'), bytesOf(catchUp)),
    });
    await vi.waitFor(() =>
      expect(acknowledge).toHaveBeenCalledWith(
        expect.objectContaining({ updateId: catchUp.updateId }),
        expect.objectContaining({ serverSeq: 6 }),
      ),
    );
    // The edit queued behind it follows in order.
    await vi.waitFor(() =>
      expect(frames(sockets[1]!, 'update')).toHaveLength(2),
    );
    expect(head.store.getSnapshot().connectivity).toBe('online');
    server.destroy();
    await realtime.dispose();
  });

  it('retires the refused queue by proof when the server already holds the whole document', async () => {
    const doc = await openDoc();
    const server = serverCopy(doc);
    let refuse!: (error: unknown) => void;
    const ready = new Promise<void>((_resolve, reject) => {
      refuse = reject;
    });
    const retireCoveredUpdates = vi.fn<
      NonNullable<WorkspaceRealtimeClientOptions['retireCoveredUpdates']>
    >(async () => undefined);
    const { realtime, sockets } = client(doc, {
      waitForPendingUpdates: () => ready,
      retireCoveredUpdates,
    });
    const started = realtime.start();
    sockets[0]!.open();
    sockets[0]!.message(fromServer(doc, server));
    await started;
    refuse(refusedForHistory());
    await vi.waitFor(() => expect(sockets).toHaveLength(2));
    sockets[1]!.open();
    sockets[1]!.message(fromServer(doc, server));
    await vi.waitFor(() => expect(retireCoveredUpdates).toHaveBeenCalledOnce());
    expect(retireCoveredUpdates.mock.calls[0]![0]).toMatchObject({
      stateVector: Y.encodeStateVector(doc.ydoc),
    });
    expect(frames(sockets[1]!, 'update')).toEqual([]);
    server.destroy();
    await realtime.dispose();
  });

  it('stops without a catch-up when the refused queue touched a protected root', async () => {
    const doc = await openDoc();
    let refuse!: (error: unknown) => void;
    const ready = new Promise<void>((_resolve, reject) => {
      refuse = reject;
    });
    const { realtime, sockets, head } = client(doc, {
      waitForPendingUpdates: () => ready,
    });
    const started = realtime.start();
    sockets[0]!.open();
    sockets[0]!.message(accepted(doc));
    await started;
    refuse(
      new DocumentUpdateRejectedError(
        'server',
        'PROTECTED_WORKSPACE_ROOT_VIOLATION',
      ),
    );
    await vi.waitFor(() =>
      expect(head.store.getSnapshot()).toMatchObject({
        connectivity: 'failed',
        syncFailure: 'update-rejected',
      }),
    );
    expect(sockets).toHaveLength(1);
    expect(frames(sockets[0]!, 'update')).toEqual([]);
    await realtime.dispose();
  });

  it('sends a catch-up once for an update the server refuses, and stops when the same update is refused again', async () => {
    const doc = await openDoc();
    const server = serverCopy(doc);
    const { realtime, sockets, head } = client(doc);
    const started = realtime.start();
    sockets[0]!.open();
    sockets[0]!.message(fromServer(doc, server));
    await started;
    doc.ydoc.getMap('meta').set('edit', true);
    const [edit] = frames(sockets[0]!, 'update');
    sockets[0]!.message({
      kind: 'updateRejected',
      documentId,
      generation: 3,
      updateId: edit.updateId,
      reason: 'malformed',
    });
    await vi.waitFor(() => expect(sockets).toHaveLength(2));
    sockets[1]!.open();
    expect(frames(sockets[1]!, 'hello')[0]).toMatchObject({ cursor: null });
    sockets[1]!.message(fromServer(doc, server));
    await vi.waitFor(() =>
      expect(frames(sockets[1]!, 'update')).toHaveLength(1),
    );
    const catchUp = frames(sockets[1]!, 'update')[0];
    expect(catchUp.updateId).not.toBe(edit.updateId);
    sockets[1]!.message({
      kind: 'updateAccepted',
      documentId,
      generation: 3,
      updateId: catchUp.updateId,
      serverSeq: 6,
      stateHash: nextStateHash(digest('a'), bytesOf(catchUp)),
    });
    // The refused update is retried after the history it needs.
    await vi.waitFor(() =>
      expect(frames(sockets[1]!, 'update')).toHaveLength(2),
    );
    expect(frames(sockets[1]!, 'update')[1].updateId).toBe(edit.updateId);
    sockets[1]!.message({
      kind: 'updateRejected',
      documentId,
      generation: 3,
      updateId: edit.updateId,
      reason: 'malformed',
    });
    await vi.waitFor(() =>
      expect(head.store.getSnapshot()).toMatchObject({
        connectivity: 'failed',
        syncFailure: 'update-rejected',
      }),
    );
    expect(sockets).toHaveLength(2);
    server.destroy();
    await realtime.dispose();
  });

  it('stops without looping when the catch-up itself is refused', async () => {
    const doc = await openDoc();
    const server = serverCopy(doc);
    doc.ydoc.getMap('meta').set('prerequisite', 'kept');
    let refuse!: (error: unknown) => void;
    const ready = new Promise<void>((_resolve, reject) => {
      refuse = reject;
    });
    const { realtime, sockets, head } = client(doc, {
      waitForPendingUpdates: () => ready,
    });
    const started = realtime.start();
    sockets[0]!.open();
    sockets[0]!.message(fromServer(doc, server));
    await started;
    refuse(refusedForHistory());
    await vi.waitFor(() => expect(sockets).toHaveLength(2));
    sockets[1]!.open();
    sockets[1]!.message(fromServer(doc, server));
    await vi.waitFor(() =>
      expect(frames(sockets[1]!, 'update')).toHaveLength(1),
    );
    sockets[1]!.message({
      kind: 'updateRejected',
      documentId,
      generation: 3,
      updateId: frames(sockets[1]!, 'update')[0].updateId,
      reason: 'malformed',
    });
    await vi.waitFor(() =>
      expect(head.store.getSnapshot()).toMatchObject({
        connectivity: 'failed',
        syncFailure: 'update-rejected',
      }),
    );
    expect(sockets).toHaveLength(2);
    expect(frames(sockets[1]!, 'update')).toHaveLength(1);
    server.destroy();
    await realtime.dispose();
  });

  it('carries an edit made before the first bootstrap in that bootstrap’s catch-up instead of failing', async () => {
    const doc = await openDoc();
    const server = serverCopy(doc);
    const freeze = vi.fn(async () => undefined);
    const { realtime, sockets, head } = client(doc, {
      freezeRealtimeUpdate: freeze,
    });
    const started = realtime.start();
    sockets[0]!.open();
    // No generation is known yet, so nothing durable can carry it.
    doc.ydoc.getMap('meta').set('before-bootstrap', 'kept');
    expect(head.store.getSnapshot().connectivity).not.toBe('failed');
    sockets[0]!.message(fromServer(doc, server));
    await started;
    await vi.waitFor(() =>
      expect(frames(sockets[0]!, 'update')).toHaveLength(1),
    );
    Y.applyUpdate(server, bytesOf(frames(sockets[0]!, 'update')[0]));
    expect(server.getMap('meta').get('before-bootstrap')).toBe('kept');
    server.destroy();
    await realtime.dispose();
  });

  it('carries a write whose freeze failed in the catch-up after a retry', async () => {
    const doc = await openDoc();
    const server = serverCopy(doc);
    const freeze = vi
      .fn<NonNullable<WorkspaceRealtimeClientOptions['freezeRealtimeUpdate']>>()
      .mockRejectedValueOnce(new Error('QuotaExceededError'))
      .mockResolvedValue(undefined);
    const { realtime, sockets, head } = client(doc, {
      freezeRealtimeUpdate: freeze,
    });
    const started = realtime.start();
    sockets[0]!.open();
    sockets[0]!.message(fromServer(doc, server));
    await started;
    doc.ydoc.getMap('meta').set('never-durable', 'kept');
    await vi.waitFor(() =>
      expect(head.store.getSnapshot().connectivity).toBe('failed'),
    );
    const retried = realtime.retryConnection();
    sockets[1]!.open();
    sockets[1]!.message(fromServer(doc, server));
    await retried;
    await vi.waitFor(() =>
      expect(frames(sockets[1]!, 'update')).toHaveLength(1),
    );
    Y.applyUpdate(server, bytesOf(frames(sockets[1]!, 'update')[0]));
    expect(server.getMap('meta').get('never-durable')).toBe('kept');
    server.destroy();
    await realtime.dispose();
  });

  it('carries a write the local check refused in the catch-up after a retry', async () => {
    const doc = await openDoc();
    const server = serverCopy(doc);
    // A transaction this document committed is judged by its own changed
    // types, not by re-inspecting its bytes.
    vi.mocked(inspectLocalWorkspaceTransaction).mockReturnValueOnce({
      ok: false,
      code: 'INVALID_WORKSPACE_UPDATE',
      protectedRoots: [],
    });
    const { realtime, sockets, head } = client(doc);
    const started = realtime.start();
    sockets[0]!.open();
    sockets[0]!.message(fromServer(doc, server));
    await started;
    doc.ydoc.getMap('meta').set('refused-locally', 'kept');
    expect(head.store.getSnapshot()).toMatchObject({
      connectivity: 'failed',
      syncFailure: 'update-rejected',
    });
    const retried = realtime.retryConnection();
    sockets[1]!.open();
    sockets[1]!.message(fromServer(doc, server));
    await retried;
    await vi.waitFor(() =>
      expect(frames(sockets[1]!, 'update')).toHaveLength(1),
    );
    Y.applyUpdate(server, bytesOf(frames(sockets[1]!, 'update')[0]));
    expect(server.getMap('meta').get('refused-locally')).toBe('kept');
    server.destroy();
    await realtime.dispose();
  });
});
