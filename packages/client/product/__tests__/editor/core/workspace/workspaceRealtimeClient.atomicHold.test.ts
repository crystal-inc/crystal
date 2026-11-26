import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { sha256 } from '@repo/shared';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  createWorkspaceRealtimeClient,
  type WorkspaceRealtimeClientOptions,
  type WorkspaceRealtimeSocket,
} from '@/features/editor/core/workspace/workspaceRealtimeClient';
import { createWorkspaceHeadController } from '@/features/editor/core/workspace/workspaceHead';
import { peerRectUpdate } from './_agentUpdates';

const digest = (fill: string) => `sha256:${fill.repeat(64)}`;
const toBase64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
const fromBase64 = (value: string) =>
  new Uint8Array(Buffer.from(value, 'base64'));
const nextStateHash = (previous: string, update: Uint8Array) =>
  `sha256:${sha256(`${previous}\0sha256:${sha256(update)}`)}`;
const nextFrame = () => new Promise((resolve) => setTimeout(resolve, 0));

type UpdateFrame = { kind: 'update'; updateId: string; update: string };

class FakeSocket implements WorkspaceRealtimeSocket {
  readyState = 0;
  readonly sent: string[] = [];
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

  close(): void {
    this.readyState = 3;
  }

  open(): void {
    this.readyState = 1;
    this.emit('open', {});
  }

  message(value: unknown): void {
    this.emit('message', { data: JSON.stringify(value) });
  }

  updateFrames(): UpdateFrame[] {
    return this.sent
      .map((value) => JSON.parse(value) as { kind: string })
      .filter((frame): frame is UpdateFrame => frame.kind === 'update');
  }

  private emit(type: string, event: unknown): void {
    for (const listener of [...(this.listeners.get(type) ?? [])])
      listener(event as never);
  }
}

const docs: WorkspaceDoc[] = [];

afterEach(async () => {
  await Promise.all(docs.splice(0).map((doc) => doc.destroy()));
});

async function openDoc(): Promise<WorkspaceDoc> {
  const doc = await WorkspaceTesting.open({ workspaceId: 'document-1' });
  docs.push(doc);
  return doc;
}

async function connect(
  doc: WorkspaceDoc,
  durable: Pick<
    WorkspaceRealtimeClientOptions,
    'freezeRealtimeUpdate' | 'discardRealtimeUpdate'
  > = {},
  server?: { stateVector: Uint8Array; state: Uint8Array },
) {
  const socket = new FakeSocket();
  const head = createWorkspaceHeadController(doc.id);
  let ordinal = 0;
  const client = createWorkspaceRealtimeClient({
    document: doc,
    endpoint: 'wss://crystal.test/realtime/workspace',
    webSocketProtocols: ['crystal-workspace-v2', 'csrf-proof'],
    head,
    webSocketFactory: () => socket,
    createUpdateId: () => `update-local-${++ordinal}`,
    scheduleReconnect: () => () => undefined,
    ...durable,
  });
  const started = client.start();
  socket.open();
  const stateVector = server?.stateVector ?? Y.encodeStateVector(doc.ydoc);
  socket.message({
    kind: 'accepted',
    documentId: doc.id,
    access: 'editor',
    generation: 3,
    currentServerSeq: 5,
    stateHash: digest('a'),
    snapshotUpdateDigest: `sha256:${sha256(Y.encodeStateAsUpdate(doc.ydoc))}`,
    stateVector: toBase64(stateVector),
    sync: toBase64(
      server?.state ?? Y.encodeStateAsUpdate(doc.ydoc, stateVector),
    ),
  });
  await started;
  return { client, head, socket };
}

/** A peer at the document's current state: what the server holds now. */
async function serverPeer(doc: WorkspaceDoc): Promise<WorkspaceDoc> {
  const peer = await WorkspaceDoc.createEphemeralFromSnapshot(
    doc.captureSnapshot(),
  );
  docs.push(peer);
  return peer;
}

function captureLocalUpdates(doc: WorkspaceDoc): Uint8Array[] {
  const updates: Uint8Array[] = [];
  doc.ydoc.on('update', (update: Uint8Array) => updates.push(update));
  return updates;
}

function addRect(doc: WorkspaceDoc, id: string): void {
  doc.getPages()[0]!.sceneGraph.addNode({
    ...createNode('rect', { transform: { x: 10, y: 10 } }),
    id,
  });
}

/** A durable outbox: what a crash leaves to send, by update id. */
function durableOutbox() {
  const records = new Map<string, Uint8Array>();
  return {
    records,
    freezeRealtimeUpdate: async (input: {
      updateId: string;
      bytes: Uint8Array;
    }) => {
      records.set(input.updateId, input.bytes.slice());
    },
    discardRealtimeUpdate: async (input: { updateId: string }) => {
      records.delete(input.updateId);
    },
  };
}

function nodeIds(doc: WorkspaceDoc): string[] {
  return [...doc.getPages()[0]!.sceneGraph.getAllNodes().keys()].sort();
}

describe('realtime publication of a held atomic action', () => {
  it('publishes an action of three chunk transactions as one merged update', async () => {
    const doc = await openDoc();
    const { socket } = await connect(doc);
    const peer = await serverPeer(doc);
    const local = captureLocalUpdates(doc);

    await doc.atomic('Insert page', async () => {
      for (const id of ['chunk-1', 'chunk-2', 'chunk-3']) {
        await doc.atomic('Insert chunk', () => addRect(doc, id));
        await nextFrame();
        expect(socket.updateFrames()).toHaveLength(0);
      }
    });

    // Three chunks plus the writes derived from them, all made while held.
    expect(local.length).toBeGreaterThanOrEqual(3);
    const frames = socket.updateFrames();
    expect(frames).toHaveLength(1);
    const sent = fromBase64(frames[0]!.update);
    expect(sent).toEqual(Y.mergeUpdates(local));

    Y.applyUpdate(peer.ydoc, sent, 'server');
    expect(nodeIds(peer)).toEqual(nodeIds(doc));
    expect(nodeIds(peer)).toEqual(
      expect.arrayContaining(['chunk-1', 'chunk-2', 'chunk-3']),
    );

    socket.message({
      kind: 'updateAccepted',
      documentId: doc.id,
      generation: 3,
      updateId: frames[0]!.updateId,
      serverSeq: 6,
      stateHash: nextStateHash(digest('a'), sent),
    });
    expect(socket.updateFrames()).toHaveLength(1);
  });

  it('sends a single-transaction action byte for byte as written', async () => {
    const doc = await openDoc();
    addRect(doc, 'only');
    const { socket } = await connect(doc);
    const local = captureLocalUpdates(doc);

    await doc.atomic('Move rect', () =>
      doc
        .getPages()[0]!
        .sceneGraph.updateComponent('only', 'transform', { x: 40 }),
    );

    expect(local).toHaveLength(1);
    const frames = socket.updateFrames();
    expect(frames).toHaveLength(1);
    expect(fromBase64(frames[0]!.update)).toEqual(local[0]);
  });

  it('leaves unheld writes on their own records, as before', async () => {
    const doc = await openDoc();
    const { socket } = await connect(doc);
    const local = captureLocalUpdates(doc);

    doc.ydoc.transact(() => addRect(doc, 'direct'), doc);

    expect(socket.updateFrames()).toHaveLength(1);
    expect(fromBase64(socket.updateFrames()[0]!.update)).toEqual(local[0]);
  });

  it('publishes a rolled-back action with its compensation, netting to nothing', async () => {
    const doc = await openDoc();
    const { socket } = await connect(doc);
    const peer = await serverPeer(doc);
    const before = nodeIds(doc);

    await expect(
      doc.atomic('Insert page', async () => {
        await doc.atomic('Insert chunk', () => addRect(doc, 'chunk-1'));
        await nextFrame();
        await doc.atomic('Insert chunk', () => addRect(doc, 'chunk-2'));
        await nextFrame();
        throw new Error('import failed');
      }),
    ).rejects.toThrow();

    expect(nodeIds(doc)).toEqual(before);
    const frames = socket.updateFrames();
    expect(frames).toHaveLength(1);
    Y.applyUpdate(peer.ydoc, fromBase64(frames[0]!.update), 'server');
    expect(nodeIds(peer)).toEqual(before);
    expect(Y.encodeStateVector(peer.ydoc)).toEqual(
      Y.encodeStateVector(doc.ydoc),
    );
  });

  it('applies a remote update arriving mid-action at once and publishes only local work', async () => {
    const doc = await openDoc();
    const { socket, head } = await connect(doc);
    const peer = await serverPeer(doc);
    const remote = await peerRectUpdate(doc, 'remote-rect');

    await doc.atomic('Insert page', async () => {
      await doc.atomic('Insert chunk', () => addRect(doc, 'chunk-1'));
      await nextFrame();
      socket.message({
        kind: 'headAdvanced',
        documentId: doc.id,
        generation: 3,
        serverSeq: 6,
        stateHash: nextStateHash(digest('a'), remote),
        updateId: 'server-6',
        update: toBase64(remote),
      });
      expect(head.store.getSnapshot().serverSequence).toBe(6);
      expect(nodeIds(doc)).toContain('remote-rect');
      await doc.atomic('Insert chunk', () => addRect(doc, 'chunk-2'));
    });

    const frames = socket.updateFrames();
    expect(frames).toHaveLength(1);
    // The server holds the remote row; the merged local update completes it.
    Y.applyUpdate(peer.ydoc, remote, 'server');
    Y.applyUpdate(peer.ydoc, fromBase64(frames[0]!.update), 'server');
    expect(nodeIds(peer)).toEqual(nodeIds(doc));
    expect(Y.encodeStateVector(peer.ydoc)).toEqual(
      Y.encodeStateVector(doc.ydoc),
    );
  });

  it('keeps every held update durable until its merged update is', async () => {
    const doc = await openDoc();
    const outbox = durableOutbox();
    const { socket } = await connect(doc, outbox);
    const local = captureLocalUpdates(doc);

    await doc.atomic('Insert page', async () => {
      for (const id of ['chunk-1', 'chunk-2']) {
        await doc.atomic('Insert chunk', () => addRect(doc, id));
        await nextFrame();
        // A crash now loses nothing: what was written is in the outbox.
        expect([...outbox.records.values()]).toEqual(local);
      }
    });

    await vi.waitFor(() => expect(socket.updateFrames()).toHaveLength(1));
    const frame = socket.updateFrames()[0]!;
    expect(fromBase64(frame.update)).toEqual(Y.mergeUpdates(local));
    // The merged update replaced the held ones in the outbox.
    await vi.waitFor(() =>
      expect([...outbox.records.keys()]).toEqual([frame.updateId]),
    );
  });

  it('writes an ordinary atomic action to the outbox exactly once', async () => {
    const doc = await openDoc();
    const outbox = durableOutbox();
    const freeze = vi.fn(outbox.freezeRealtimeUpdate);
    const discard = vi.fn(outbox.discardRealtimeUpdate);
    const { socket } = await connect(doc, {
      freezeRealtimeUpdate: freeze,
      discardRealtimeUpdate: discard,
    });

    await doc.atomic('Add rect', () => addRect(doc, 'rect-1'));
    await vi.waitFor(() => expect(socket.updateFrames()).toHaveLength(1));
    await nextFrame();

    expect(freeze).toHaveBeenCalledTimes(1);
    expect(discard).not.toHaveBeenCalled();
    expect([...outbox.records.keys()]).toEqual([
      socket.updateFrames()[0]!.updateId,
    ]);
  });

  it('publishes what an open hold wrote before it attached only once the hold releases', async () => {
    const doc = await openDoc();
    const server = {
      stateVector: Y.encodeStateVector(doc.ydoc),
      state: Y.encodeStateAsUpdate(doc.ydoc),
    };
    const peer = await serverPeer(doc);
    const releaseHold = doc.holdOutboundForAtomic();
    addRect(doc, 'held-before-attach');

    const { socket } = await connect(doc, {}, server);
    await nextFrame();
    expect(socket.updateFrames()).toHaveLength(0);

    releaseHold();
    await vi.waitFor(() => expect(socket.updateFrames()).toHaveLength(1));
    Y.applyUpdate(peer.ydoc, fromBase64(socket.updateFrames()[0]!.update));
    expect(nodeIds(peer)).toContain('held-before-attach');
  });

  it('leaves held updates durable when the client is disposed mid-action', async () => {
    const doc = await openDoc();
    const outbox = durableOutbox();
    const { socket, client } = await connect(doc, outbox);
    const local = captureLocalUpdates(doc);

    await doc.atomic('Insert page', async () => {
      await doc.atomic('Insert chunk', () => addRect(doc, 'chunk-1'));
      await client.dispose();
    });

    expect(socket.updateFrames()).toHaveLength(0);
    expect([...outbox.records.values()]).toEqual(local);
  });

  it('drops a held action when the client is disposed mid-action', async () => {
    const doc = await openDoc();
    const { socket, client } = await connect(doc);

    await doc.atomic('Insert page', async () => {
      await doc.atomic('Insert chunk', () => addRect(doc, 'chunk-1'));
      await client.dispose();
      await doc.atomic('Insert chunk', () => addRect(doc, 'chunk-2'));
    });

    expect(socket.updateFrames()).toHaveLength(0);
    // The live document keeps the action for the next attach's catch-up.
    expect(nodeIds(doc)).toEqual(
      expect.arrayContaining(['chunk-1', 'chunk-2']),
    );
  });
});
