import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { sha256 } from '@repo/shared';
import {
  encodeAuthorHeader,
  REALTIME_AUTHOR_HEADER,
} from '@repo/api-contracts';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  createWorkspaceRealtimeClient,
  type WorkspaceRealtimeSocket,
} from '@/features/editor/core/workspace/workspaceRealtimeClient';
import { createWorkspaceHeadController } from '@/features/editor/core/workspace/workspaceHead';
import { subscribeWorkspaceCanonicalActivity } from '@/features/editor/core/workspace/workspaceCanonicalActivity';
import { createEditorSpace } from '@/features/editor/core/editor-space/editorSpace';
import {
  publishOwnedCanvasEngine,
  type CanvasEngineResetPort,
} from '@/features/editor/core/engine/currentCanvasEngine';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { mainCanvasSession } from '@/features/editor/core/workspace/currentMainCanvasSession';
import { peerRectUpdate } from './_agentUpdates';

const digest = (fill: string) => `sha256:${fill.repeat(64)}`;
const toBase64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
const nextStateHash = (previous: string, update: Uint8Array) =>
  `sha256:${sha256(`${previous}\0sha256:${sha256(update)}`)}`;

const AGENT_FOR_USER_1 = {
  kind: 'agent',
  runId: 'run-1',
  onBehalfOf: 'user-1',
} as const;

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

  serverClose(code = 1006, reason = ''): void {
    this.readyState = 3;
    this.emit('close', { code, reason });
  }

  message(value: unknown): void {
    this.emit('message', { data: JSON.stringify(value) });
  }

  updateFrames(): unknown[] {
    return this.sent
      .map((value) => JSON.parse(value) as { kind: string })
      .filter((frame) => frame.kind === 'update');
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

async function openDoc(workspaceId = 'document-1'): Promise<WorkspaceDoc> {
  const doc = await WorkspaceTesting.open({ workspaceId });
  docs.push(doc);
  return doc;
}

async function connect(
  doc: WorkspaceDoc,
  currentUserId: string | null,
  fetch?: typeof globalThis.fetch,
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
    currentUserId: () => currentUserId,
    fetch,
  });
  const started = client.start();
  socket.open();
  const stateVector = Y.encodeStateVector(doc.ydoc);
  socket.message({
    kind: 'accepted',
    documentId: doc.id,
    access: 'editor',
    generation: 3,
    currentServerSeq: 5,
    stateHash: digest('a'),
    snapshotUpdateDigest: `sha256:${sha256(Y.encodeStateAsUpdate(doc.ydoc))}`,
    stateVector: toBase64(stateVector),
    sync: toBase64(Y.encodeStateAsUpdate(doc.ydoc, stateVector)),
  });
  await started;
  return { client, head, socket };
}

function inlineHead(
  doc: WorkspaceDoc,
  bytes: Uint8Array,
  author: unknown,
  serverSeq = 6,
  previous = digest('a'),
) {
  return {
    kind: 'headAdvanced',
    documentId: doc.id,
    generation: 3,
    serverSeq,
    stateHash: nextStateHash(previous, bytes),
    updateId: `server-${serverSeq}`,
    update: toBase64(bytes),
    ...(author === undefined ? {} : { author }),
  };
}

/** A replay server holding one row at seq 6; `inline: false` serves it as a binary read. */
function replayServer(
  bytes: Uint8Array,
  item: Readonly<{ author?: unknown; header?: string; inline: boolean }>,
) {
  const stateHash = nextStateHash(digest('a'), bytes);
  return vi.fn(async (input: string) => {
    const url = new URL(input);
    if (/\/updates\/6$/.test(url.pathname))
      return new Response(new Uint8Array(bytes), {
        headers:
          item.header === undefined
            ? {}
            : { [REALTIME_AUTHOR_HEADER]: item.header },
      });
    return new Response(
      JSON.stringify({
        documentId: 'document-1',
        generation: 3,
        headSeq: 6,
        headStateHash: stateHash,
        items: [
          {
            serverSeq: 6,
            generation: 3,
            updateId: 'replayed-6',
            updateHash: `sha256:${sha256(bytes)}`,
            stateHash,
            byteLength: bytes.byteLength,
            update: item.inline ? toBase64(bytes) : null,
            ...(item.author === undefined ? {} : { author: item.author }),
          },
        ],
        nextSeq: 6,
        hasMore: false,
      }),
      { headers: { 'content-type': 'application/json' } },
    );
  });
}

describe('author-aware realtime apply', () => {
  it('applies an agent headAdvanced for the initiating user under the tracked agent origin, and for another user as remote', async () => {
    const docA = await openDoc();
    const a = await connect(docA, 'user-1');
    const bytes = await peerRectUpdate(docA, 'agent-rect');
    a.socket.message(inlineHead(docA, bytes, AGENT_FOR_USER_1));
    expect(a.head.store.getSnapshot().serverSequence).toBe(6);
    expect(docA.getPages()[0]!.sceneGraph.getNode('agent-rect')).toBeDefined();
    expect(docA.undo.peekUndoLabel()).toBe('Agent');
    docA.undo.undo();
    expect(
      docA.getPages()[0]!.sceneGraph.getNode('agent-rect'),
    ).toBeUndefined();
    await a.client.dispose();

    const docB = await openDoc();
    const b = await connect(docB, 'user-2');
    const stackBefore = docB.undo.undoEntries().length;
    b.socket.message(
      inlineHead(
        docB,
        await peerRectUpdate(docB, 'agent-rect'),
        AGENT_FOR_USER_1,
      ),
    );
    expect(b.head.store.getSnapshot().serverSequence).toBe(6);
    expect(docB.getPages()[0]!.sceneGraph.getNode('agent-rect')).toBeDefined();
    expect(docB.undo.undoEntries().length).toBe(stackBefore);
    await b.client.dispose();
  });

  it('publishes canonical before/apply only once with exact verified receipt and isolates decorative failures', async () => {
    const doc = await openDoc();
    const { client, head, socket } = await connect(doc, 'user-1');
    const seen: {
      phase: string;
      present: boolean;
      generation: number;
      serverSequence: number;
      stateHash: string;
    }[] = [];
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const offError = subscribeWorkspaceCanonicalActivity(doc, () => {
      throw new Error('decorative failure');
    });
    const off = subscribeWorkspaceCanonicalActivity(doc, (activity) =>
      seen.push({
        ...activity,
        present: !!doc.getPages()[0]!.sceneGraph.getNode('observed-rect'),
      }),
    );
    const bytes = await peerRectUpdate(doc, 'observed-rect');
    const frame = inlineHead(doc, bytes, AGENT_FOR_USER_1);
    socket.message(frame);
    socket.message(frame);
    expect(
      seen.map((s) => [
        s.phase,
        s.present,
        s.generation,
        s.serverSequence,
        s.stateHash,
      ]),
    ).toEqual([
      ['before', false, 3, 6, frame.stateHash],
      ['applied', true, 3, 6, frame.stateHash],
    ]);
    expect(head.store.getSnapshot().serverSequence).toBe(6);
    expect(doc.undo.undoEntries()).toHaveLength(1);
    off();
    offError();
    errors.mockRestore();
    await client.dispose();
  });

  it('attributes actual dependent instances to an agent canonical variant write', async () => {
    const doc = await openDoc('component-activity');
    const graph = doc.getPages()[0]!.sceneGraph;
    graph.addNode({
      ...createNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
      id: 'set',
    });
    graph.addNode(
      {
        ...createNode('frame', {
          componentVariant: { coordinates: {} },
          transform: { width: 100, height: 100 },
        }),
        id: 'variant',
      },
      'set',
    );
    graph.addNode({
      ...createNode('frame', {
        instance: { componentSetId: 'set', variantId: 'variant' },
        instanceOverrides: { properties: [] },
      }),
      id: 'instance',
    });
    const { client, socket } = await connect(doc, 'user-1');
    const peer = await WorkspaceDoc.createEphemeralFromSnapshot(
      doc.captureSnapshot(),
    );
    const before = Y.encodeStateVector(peer.ydoc);
    peer
      .getPages()[0]!
      .sceneGraph.updateComponent('variant', 'transform', {
        width: 240,
        height: 90,
      });
    const bytes = Y.encodeStateAsUpdate(peer.ydoc, before);
    await peer.destroy();
    const seen: string[][] = [];
    const off = subscribeWorkspaceCanonicalActivity(doc, (e) => {
      if (e.phase === 'applied') seen.push([...e.nodeIds]);
    });
    socket.message(inlineHead(doc, bytes, AGENT_FOR_USER_1));
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain('variant');
    expect(seen[0]).toContain('instance');
    off();
    await client.dispose();
  });

  it('keeps each own-agent row as a separate default-labeled undo entry', async () => {
    const doc = await openDoc();
    const { client, socket } = await connect(doc, 'user-1');
    const first = await peerRectUpdate(doc, 'hero');
    socket.message(inlineHead(doc, first, AGENT_FOR_USER_1));
    const second = await peerRectUpdate(doc, 'footer');
    socket.message(
      inlineHead(
        doc,
        second,
        AGENT_FOR_USER_1,
        7,
        nextStateHash(digest('a'), first),
      ),
    );
    expect(doc.undo.peekUndoLabel()).toBe('Agent');
    doc.undo.undo();
    expect(doc.getPages()[0]!.sceneGraph.getNode('footer')).toBeUndefined();
    expect(doc.getPages()[0]!.sceneGraph.getNode('hero')).toBeDefined();
    expect(doc.undo.peekUndoLabel()).toBe('Agent');
    await client.dispose();
  });

  // The unified agent log has no canonical row/step-label publication contract.
  // Exercise document/history ownership rather than the removed design-run log.
  it('applies a repeated canonical own-agent row only once', async () => {
    const doc = await openDoc('document-repeated-agent-row');
    const { client, head, socket } = await connect(doc, 'user-1');
    const frame = inlineHead(
      doc,
      await peerRectUpdate(doc, 'hero'),
      AGENT_FOR_USER_1,
    );
    socket.message(frame);
    socket.message(frame);
    expect(head.store.getSnapshot().serverSequence).toBe(6);
    expect(doc.undo.undoEntries()).toHaveLength(1);
    expect(doc.undo.peekUndoLabel()).toBe('Agent');
    doc.undo.undo();
    expect(doc.getPages()[0]!.sceneGraph.getNode('hero')).toBeUndefined();
    doc.undo.redo();
    expect(doc.getPages()[0]!.sceneGraph.getNode('hero')).toBeDefined();
    await client.dispose();
  });

  it('keeps the bounded own-agent history usable while its persistent client stays open', async () => {
    const doc = await openDoc('document-agent-history-bound');
    const { client, socket } = await connect(doc, 'user-1');
    let previous = digest('a');
    for (let row = 0; row < 105; row++) {
      const bytes = await peerRectUpdate(doc, `agent-node-${row}`);
      socket.message(
        inlineHead(doc, bytes, AGENT_FOR_USER_1, 6 + row, previous),
      );
      previous = nextStateHash(previous, bytes);
    }
    expect(doc.undo.undoEntries()).toHaveLength(100);
    expect(doc.undo.peekUndoLabel()).toBe('Agent');
    await doc.undo.undoAsync();
    expect(
      doc.getPages()[0]!.sceneGraph.getNode('agent-node-104'),
    ).toBeUndefined();
    expect(
      doc.getPages()[0]!.sceneGraph.getNode('agent-node-103'),
    ).toBeDefined();
    await doc.undo.redoAsync();
    expect(
      doc.getPages()[0]!.sceneGraph.getNode('agent-node-104'),
    ).toBeDefined();
    await client.dispose();
  });

  it('keeps a frame without an author, and a user-authored one, untracked', async () => {
    const doc = await openDoc();
    const { client, socket } = await connect(doc, 'user-1');
    const first = await peerRectUpdate(doc, 'plain');
    socket.message(inlineHead(doc, first, undefined));
    const second = await peerRectUpdate(doc, 'user');
    socket.message(
      inlineHead(
        doc,
        second,
        { kind: 'user' },
        7,
        nextStateHash(digest('a'), first),
      ),
    );
    expect(doc.getPages()[0]!.sceneGraph.getNode('user')).toBeDefined();
    expect(doc.undo.canUndo()).toBe(false);
    await client.dispose();
  });

  it('does not echo an agent update back to the server', async () => {
    const doc = await openDoc();
    const { client, socket } = await connect(doc, 'user-1');
    socket.message(
      inlineHead(
        doc,
        await peerRectUpdate(doc, 'agent-rect'),
        AGENT_FOR_USER_1,
      ),
    );
    expect(socket.updateFrames()).toEqual([]);
    doc.ydoc.transact(() => doc.ydoc.getMap('meta').set('local', 1), doc);
    expect(socket.updateFrames()).toHaveLength(1);
    await client.dispose();
  });

  it('tracks a replayed agent row from the page item author', async () => {
    const doc = await openDoc();
    const bytes = await peerRectUpdate(doc, 'replayed');
    const fetch = replayServer(bytes, {
      author: AGENT_FOR_USER_1,
      inline: true,
    });
    const { client, head, socket } = await connect(
      doc,
      'user-1',
      fetch as unknown as typeof globalThis.fetch,
    );
    socket.message({
      kind: 'headAdvanced',
      documentId: doc.id,
      generation: 3,
      serverSeq: 6,
      stateHash: nextStateHash(digest('a'), bytes),
    });
    await vi.waitFor(() =>
      expect(head.store.getSnapshot().serverSequence).toBe(6),
    );
    expect(doc.undo.peekUndoLabel()).toBe('Agent');
    expect(socket.updateFrames()).toEqual([]);
    await client.dispose();
  });

  it('falls back to the binary row header author when the page item carries none', async () => {
    const doc = await openDoc();
    const bytes = await peerRectUpdate(doc, 'replayed');
    const fetch = replayServer(bytes, {
      header: encodeAuthorHeader(AGENT_FOR_USER_1),
      inline: false,
    });
    const { client, head, socket } = await connect(
      doc,
      'user-1',
      fetch as unknown as typeof globalThis.fetch,
    );
    socket.message({
      kind: 'headAdvanced',
      documentId: doc.id,
      generation: 3,
      serverSeq: 6,
      stateHash: nextStateHash(digest('a'), bytes),
    });
    await vi.waitFor(() =>
      expect(head.store.getSnapshot().serverSequence).toBe(6),
    );
    expect(doc.undo.peekUndoLabel()).toBe('Agent');
    await client.dispose();
  });
  it('tracks a resume handshake row by its author: the initiating user gets the step, another user does not', async () => {
    const doc = await openDoc();
    const { client, head, socket } = await connect(doc, 'user-1');
    socket.serverClose();
    const mine = await peerRectUpdate(doc, 'mine');
    const theirs = await peerRectUpdate(doc, 'theirs');
    const mineHash = nextStateHash(digest('a'), mine);
    const theirsHash = nextStateHash(mineHash, theirs);
    const stackBefore = doc.undo.undoEntries().length;
    const reconnect = client.retryConnection();
    socket.open();
    socket.message({
      kind: 'missingUpdates',
      access: 'editor',
      documentId: doc.id,
      generation: 3,
      currentServerSeq: 7,
      stateHash: theirsHash,
      updates: [
        {
          documentId: doc.id,
          generation: 3,
          updateId: 'server-6',
          update: toBase64(mine),
          serverSeq: 6,
          stateHash: mineHash,
          author: AGENT_FOR_USER_1,
        },
        {
          documentId: doc.id,
          generation: 3,
          updateId: 'server-7',
          update: toBase64(theirs),
          serverSeq: 7,
          stateHash: theirsHash,
          author: { kind: 'agent', runId: 'run-2', onBehalfOf: 'user-2' },
        },
      ],
    });
    await reconnect;
    expect(head.store.getSnapshot().serverSequence).toBe(7);
    expect(doc.getPages()[0]!.sceneGraph.getNode('theirs')).toBeDefined();
    expect(doc.undo.undoEntries().length).toBe(stackBefore + 1);
    expect(doc.undo.peekUndoLabel()).toBe('Agent');
    expect(socket.updateFrames()).toEqual([]);
    doc.undo.undo();
    expect(doc.getPages()[0]!.sceneGraph.getNode('mine')).toBeUndefined();
    expect(doc.getPages()[0]!.sceneGraph.getNode('theirs')).toBeDefined();
    await client.dispose();
  });
});

describe('a large live write', () => {
  it('stages a remote removal only in the live views of its document', async () => {
    const doc = await openDoc('receiving-document');
    const page = doc.getPages()[0]!;
    page.sceneGraph.batchUpdate(() => {
      const frame = { ...createNode('frame', {}), id: 'shared-frame' };
      page.sceneGraph.addNode(frame);
      for (let i = 0; i < 63; i += 1)
        page.sceneGraph.addNode({ ...createNode('rect', {}), id: `child-${i}` }, frame.id);
    });
    const other = await openDoc('other-document');
    other.addPage('Same page ID', { id: page.id });
    other.getPage(page.id)!.sceneGraph.addNode({ ...createNode('frame', {}), id: 'shared-frame' });
    const live = await connect(doc, 'user-1');
    const peer = await WorkspaceDoc.createEphemeralFromSnapshot(doc.captureSnapshot());
    docs.push(peer);
    const before = Y.encodeStateVector(peer.ydoc);
    peer.getPages()[0]!.sceneGraph.removeNode('shared-frame');
    const update = Y.encodeStateAsUpdate(peer.ydoc, before);

    const space = createEditorSpace();
    const releases: (() => void)[] = [];
    const view = (document: WorkspaceDoc, viewId: string) => {
      const signal = new AbortController().signal;
      const end = vi.fn();
      const beginDeparture = vi.fn(() => ({ end }));
      const engine = {
        id: viewId,
        landings: { beginDeparture },
      } as unknown as CanvasEngineResetPort;
      const session = {
        document,
        binding: { isCurrent: () => true },
        getEngine: () => engine,
      } as unknown as CanvasSession;
      releases.push(space.register({
        descriptor: { viewId, paneId: viewId, resource: { kind: 'canvas', key: page.id } },
        signal,
        canvasSession: () => session,
        commands: {},
        release: () => {},
      }));
      return { session, engine, beginDeparture, end };
    };
    const main = view(other, 'main');
    const side = view(doc, 'side');
    const second = view(doc, 'second');
    releases.push(mainCanvasSession.publish({ session: main.session, space }));
    releases.push(publishOwnedCanvasEngine(main.engine));
    try {
      live.socket.message(inlineHead(doc, update, AGENT_FOR_USER_1));
      await vi.waitFor(() =>
        expect(live.head.store.getSnapshot().serverSequence).toBe(6),
      );
      expect(main.beginDeparture).not.toHaveBeenCalled();
      for (const matching of [side, second]) {
        expect(matching.beginDeparture).toHaveBeenCalledExactlyOnceWith({
          pageId: page.id,
          rootIds: ['shared-frame'],
        });
        expect(matching.end).toHaveBeenCalledOnce();
      }
    } finally {
      for (const release of releases.reverse()) release();
      await live.client.dispose();
    }
  });

  it('integrates over several tasks, publishes its head at the end, and holds later frames behind it', async () => {
    const doc = await openDoc();
    const live = await connect(doc, 'user-1');
    const peer = await WorkspaceDoc.createEphemeralFromSnapshot(doc.captureSnapshot());
    const before = Y.encodeStateVector(peer.ydoc);
    peer.ydoc.transact(() => {
      const graph = peer.getPages()[0]!.sceneGraph;
      for (let i = 0; i < 600; i += 1)
        graph.addNode({
          ...createNode('rect', { transform: { x: i, y: i } }),
          id: `big-${i}`,
          name: `A fairly long layer name for row ${i} of the generated table`,
        });
    }, 'peer');
    const big = Y.encodeStateAsUpdate(peer.ydoc, before);
    const afterBig = Y.encodeStateVector(peer.ydoc);
    peer.ydoc.transact(() => {
      peer.getPages()[0]!.sceneGraph.addNode({ ...createNode('rect', {}), id: 'after' });
    }, 'peer');
    const next = Y.encodeStateAsUpdate(peer.ydoc, afterBig);
    await peer.destroy();
    expect(big.byteLength).toBeGreaterThan(64 * 1024);

    const graph = doc.getPages()[0]!.sceneGraph;
    const counts: number[] = [];
    const now = Date.now.bind(Date);
    let elapsed = 0;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now() + elapsed);
    const stop = graph.subscribeAll(() => {
      counts.push(graph.getAllNodes().size);
      // Each successive part arrives beyond the normal history capture window.
      elapsed += 750;
    });
    try {
      const first = inlineHead(doc, big, AGENT_FOR_USER_1);
      live.socket.message(first);
      live.socket.message(inlineHead(doc, next, AGENT_FOR_USER_1, 7, first.stateHash));
      expect(live.head.store.getSnapshot().serverSequence).toBe(5);
      await vi.waitFor(() =>
        expect(live.head.store.getSnapshot().serverSequence).toBe(7),
      );
    } finally {
      stop();
      clock.mockRestore();
    }
    expect(counts.length).toBeGreaterThan(2);
    for (let i = 0; i < 600; i += 1) expect(graph.getNode(`big-${i}`)).toBeDefined();
    expect(graph.getNode('after')).toBeDefined();
    expect(live.socket.sent.map((v) => JSON.parse(v).kind)).not.toContain('resync');
    doc.undo.undo();
    expect(graph.getNode('after')).toBeUndefined();
    doc.undo.undo();
    expect(graph.getNode('big-0')).toBeUndefined();
    expect(graph.getNode('big-599')).toBeUndefined();
  });
});
