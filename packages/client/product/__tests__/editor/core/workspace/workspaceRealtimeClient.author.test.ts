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
  type WorkspaceRealtimeClientOptions,
  type WorkspaceRealtimeSocket,
} from '@/features/editor/core/workspace/workspaceRealtimeClient';
import { createWorkspaceHeadController } from '@/features/editor/core/workspace/workspaceHead';
import { subscribeWorkspaceCanonicalActivity } from '@/features/editor/core/workspace/workspaceCanonicalActivity';
import { trackWorkspaceWrite } from '@/features/editor/core/workspace/applyWorkspaceUpdateInParts';
import {
  AGENT_TURN_LANDING_GRACE_MS,
  attachAgentTurnLifecycle,
  forgetAgentTurn,
  releaseLiveAgentTurn,
  reportAgentTurn,
} from '@/features/editor/core/workspace/agentTurnHistory';
import { createEditorSpace } from '@/features/editor/core/editor-space/editorSpace';
import {
  publishOwnedCanvasEngine,
  type CanvasEngineResetPort,
} from '@/features/editor/core/engine/currentCanvasEngine';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { mainCanvasSession } from '@/features/editor/core/workspace/currentMainCanvasSession';import { peerRectUpdate } from './_agentUpdates';

// Lets a test make one part of a parted write fail, as a corrupt part would.
const partFault = vi.hoisted(() => ({ fail: null as null | (() => boolean) }));
vi.mock('@repo/workspace', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@repo/workspace')>();
  type Parts = ReturnType<typeof actual.createWorkspaceUpdateParts>;
  const faulty = (parts: Parts | null): Parts | null =>
    parts && {
      next: (size: number) => {
        if (partFault.fail?.()) {
          partFault.fail = null;
          throw new Error('PART_FAILED');
        }
        return parts.next(size);
      },
    } as Parts;
  return {
    ...actual,
    createWorkspaceUpdateParts: (
      ...args: Parameters<typeof actual.createWorkspaceUpdateParts>
    ) => faulty(actual.createWorkspaceUpdateParts(...args)),
    workspaceUpdatePartsIfLarge: (
      ...args: Parameters<typeof actual.workspaceUpdatePartsIfLarge>
    ) => faulty(actual.workspaceUpdatePartsIfLarge(...args)),
  };
});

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
  options?: Pick<WorkspaceRealtimeClientOptions, 'enqueueLargeUpdate' | 'setTimer'>,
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
    ...options,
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
  item: Readonly<{
    author?: unknown;
    header?: string;
    inline: boolean;
    updateId?: string;
  }>,
) {
  const stateHash = nextStateHash(digest('a'), bytes);
  return vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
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
            updateId: item.updateId ?? 'replayed-6',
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

async function largePeerInsert(
  doc: WorkspaceDoc,
  addMore?: (graph: ReturnType<WorkspaceDoc['getPages']>[number]['sceneGraph']) => void,
): Promise<Uint8Array> {
  const peer = await WorkspaceDoc.createEphemeralFromSnapshot(
    doc.captureSnapshot(),
  );
  try {
    const before = Y.encodeStateVector(peer.ydoc);
    const graph = peer.getPages()[0]!.sceneGraph;
    graph.batchUpdate(() => {
      addMore?.(graph);
      for (let i = 0; i < 600; i += 1)
        graph.addNode({ ...createNode('rect', {}), id: `replayed-${i}` });
    });
    return Y.encodeStateAsUpdate(peer.ydoc, before);
  } finally {
    await peer.destroy();
  }
}

const replayHead = (documentId: string, update: Uint8Array) => ({
  kind: 'headAdvanced',
  documentId,
  generation: 3,
  serverSeq: 6,
  stateHash: nextStateHash(digest('a'), update),
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function observeFirstReplayPart(doc: WorkspaceDoc) {
  const graph = doc.getPages()[0]!.sceneGraph;
  const firstPart = deferred<number>();
  const now = performance.now.bind(performance);
  let firstPartObserved = false;
  const clock = vi
    .spyOn(performance, 'now')
    .mockImplementation(() => now() + (firstPartObserved ? 5 : 0));
  const stop = graph.subscribeAll(() => {
    firstPartObserved = true;
    firstPart.resolve(graph.getAllNodes().size);
  });
  return {
    firstPart: firstPart.promise,
    dispose() {
      stop();
      clock.mockRestore();
    },
  };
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

  it('lands the rows of one run as one default-labeled step, and another run’s as its own', async () => {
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
    const third = await peerRectUpdate(doc, 'aside');
    socket.message(
      inlineHead(
        doc,
        third,
        { ...AGENT_FOR_USER_1, runId: 'run-2' },
        8,
        nextStateHash(nextStateHash(digest('a'), first), second),
      ),
    );
    const graph = doc.getPages()[0]!.sceneGraph;
    expect(doc.undo.undoEntries()).toHaveLength(2);
    expect(doc.undo.peekUndoLabel()).toBe('Agent');
    doc.undo.undo();
    expect(graph.getNode('aside')).toBeUndefined();
    expect(graph.getNode('footer')).toBeDefined();
    doc.undo.undo();
    expect(graph.getNode('footer')).toBeUndefined();
    expect(graph.getNode('hero')).toBeUndefined();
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
        inlineHead(
          doc,
          bytes,
          { ...AGENT_FOR_USER_1, runId: `run-${row}` },
          6 + row,
          previous,
        ),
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

/** The bytes a peer produces by renaming `id` in `doc`'s first page. */
async function peerRename(
  doc: WorkspaceDoc,
  id: string,
  name: string,
): Promise<Uint8Array> {
  const peer = await WorkspaceDoc.createEphemeralFromSnapshot(
    doc.captureSnapshot(),
  );
  const before = Y.encodeStateVector(peer.ydoc);
  peer.ydoc.transact(
    () => peer.getPages()[0]!.sceneGraph.updateNode(id, { name }),
    'peer',
  );
  const update = Y.encodeStateAsUpdate(peer.ydoc, before);
  await peer.destroy();
  return update;
}

describe('an agent turn still running', () => {
  /** Rows of the document, each chained on the previous one's head. */
  function rows(doc: WorkspaceDoc, socket: FakeSocket, start = { seq: 6, hash: digest('a') }) {
    return (bytes: Uint8Array, author: unknown = AGENT_FOR_USER_1) => {
      socket.message(inlineHead(doc, bytes, author, start.seq, start.hash));
      start.hash = nextStateHash(start.hash, bytes);
      start.seq += 1;
    };
  }
  const landed = (doc: WorkspaceDoc, length: number) =>
    vi.waitFor(() => expect(doc.undo.undoEntries()).toHaveLength(length), {
      timeout: AGENT_TURN_LANDING_GRACE_MS * 4,
    });
  const labels = (doc: WorkspaceDoc) =>
    doc.undo.undoEntries().map((entry) => entry.meta.get('label'));

  it('keeps the turn out of Cmd+Z and Cmd+Shift+Z, then lands it as one step', async () => {
    const doc = await openDoc();
    const graph = doc.getPages()[0]!.sceneGraph;
    const release = attachAgentTurnLifecycle(doc);
    reportAgentTurn(doc, 'run-1', 'running', 'live');
    const { client, socket } = await connect(doc, 'user-1');
    const row = rows(doc, socket);
    row(await peerRectUpdate(doc, 'hero'));
    await doc.atomic('Mine', () => {
      graph.addNode({ ...createNode('rect', {}), id: 'mine' });
    });
    row(await peerRectUpdate(doc, 'footer'));

    expect(labels(doc)).toEqual(['Mine']);
    await doc.undo.undoAsync();
    await doc.undo.undoAsync();
    expect(graph.getNode('mine')).toBeUndefined();
    expect(graph.getNode('hero')).toBeDefined();
    expect(graph.getNode('footer')).toBeDefined();

    reportAgentTurn(doc, 'run-1', 'ended', 'live');
    await landed(doc, 1);
    expect(doc.undo.peekUndoLabel()).toBe('Agent');
    // The user's undone edit stays redoable across the landing.
    expect(doc.undo.canRedo()).toBe(true);
    await doc.undo.redoAsync();
    expect(graph.getNode('mine')).toBeDefined();
    expect(labels(doc)).toEqual(['Agent', 'Mine']);
    await doc.undo.undoAsync();
    await doc.undo.undoAsync();
    expect(graph.getNode('hero')).toBeUndefined();
    expect(graph.getNode('footer')).toBeUndefined();
    release();
    await client.dispose();
  });

  it('lands a turn never reported once its writes go quiet, and joins its late rows', async () => {
    const doc = await openDoc();
    const graph = doc.getPages()[0]!.sceneGraph;
    const release = attachAgentTurnLifecycle(doc);
    const { client, socket } = await connect(doc, 'user-1');
    const row = rows(doc, socket);
    row(await peerRectUpdate(doc, 'hero'));
    expect(doc.undo.undoEntries()).toHaveLength(0);
    await landed(doc, 1);
    await doc.atomic('Mine', () => {
      graph.addNode({ ...createNode('rect', {}), id: 'mine' });
    });
    // A late row joins the turn's step though the user did something since.
    row(await peerRectUpdate(doc, 'footer'));
    await new Promise((resolve) => setTimeout(resolve, AGENT_TURN_LANDING_GRACE_MS * 2));
    expect(labels(doc)).toEqual(['Agent', 'Mine']);
    await doc.undo.undoAsync();
    await doc.undo.undoAsync();
    expect(graph.getNode('hero')).toBeUndefined();
    expect(graph.getNode('footer')).toBeUndefined();
    // Once undone, a later row is a step of its own and leaves the redo.
    row(await peerRectUpdate(doc, 'aside'));
    await landed(doc, 1);
    expect(doc.undo.redoEntries()).toHaveLength(2);
    release();
    await client.dispose();
  });

  it('lets a summary end a turn once its log closed, never reopen one, nor decide a live one', async () => {
    const doc = await openDoc();
    const release = attachAgentTurnLifecycle(doc);
    reportAgentTurn(doc, 'run-1', 'running', 'live');
    const { client, socket } = await connect(doc, 'user-1');
    rows(doc, socket)(await peerRectUpdate(doc, 'hero'));
    // While the log is there, a listing (possibly older than it) decides nothing.
    reportAgentTurn(doc, 'run-1', 'paused', 'summary');
    reportAgentTurn(doc, 'run-1', 'ended', 'summary');
    await new Promise((resolve) => setTimeout(resolve, AGENT_TURN_LANDING_GRACE_MS * 2));
    expect(doc.undo.undoEntries()).toHaveLength(0);
    releaseLiveAgentTurn(doc, 'run-1');
    reportAgentTurn(doc, 'run-1', 'ended', 'summary');
    await landed(doc, 1);
    reportAgentTurn(doc, 'run-1', 'running', 'summary');
    release();
    await client.dispose();
  });

  it('continues a paused turn’s step once it resumes', async () => {
    const doc = await openDoc();
    const release = attachAgentTurnLifecycle(doc);
    reportAgentTurn(doc, 'run-1', 'running', 'live');
    const { client, socket } = await connect(doc, 'user-1');
    const row = rows(doc, socket);
    row(await peerRectUpdate(doc, 'hero'));
    reportAgentTurn(doc, 'run-1', 'paused', 'live');
    await landed(doc, 1);
    reportAgentTurn(doc, 'run-1', 'running', 'live');
    row(await peerRectUpdate(doc, 'footer'));
    reportAgentTurn(doc, 'run-1', 'ended', 'live');
    await new Promise((resolve) => setTimeout(resolve, AGENT_TURN_LANDING_GRACE_MS * 2));
    expect(doc.undo.undoEntries()).toHaveLength(1);
    await doc.undo.undoAsync();
    expect(doc.getPages()[0]!.sceneGraph.getNode('footer')).toBeUndefined();
    expect(doc.getPages()[0]!.sceneGraph.getNode('hero')).toBeUndefined();
    release();
    await client.dispose();
  });

  it('undoes an edit the turn wrote over as its own step, never an older edit', async () => {
    const doc = await openDoc();
    const graph = doc.getPages()[0]!.sceneGraph;
    await doc.atomic('Setup', () => {
      graph.addNode({ ...createNode('rect', {}), id: 'existing', name: 'Before' });
      graph.addNode({ ...createNode('rect', {}), id: 'other', name: 'Other' });
    });
    doc.undo.history.clear();
    await doc.atomic('Older', () => graph.updateNode('other', { name: 'Older' }));
    const release = attachAgentTurnLifecycle(doc);
    reportAgentTurn(doc, 'run-1', 'running', 'live');
    const { client, socket } = await connect(doc, 'user-1');
    const row = rows(doc, socket);
    await doc.atomic('Rename', () => graph.updateNode('existing', { name: 'Mine' }));
    row(await peerRename(doc, 'existing', 'Agent'));
    expect(graph.getNode('existing')?.name).toBe('Agent');

    await doc.undo.undoAsync();
    expect(graph.getNode('existing')?.name).toBe('Agent');
    expect(graph.getNode('other')?.name).toBe('Older');
    await doc.undo.undoAsync();
    expect(graph.getNode('other')?.name).toBe('Other');

    // Landed, the turn undoes past the rename the user already took back.
    reportAgentTurn(doc, 'run-1', 'ended', 'live');
    await landed(doc, 1);
    await doc.undo.undoAsync();
    expect(graph.getNode('existing')?.name).toBe('Before');
    release();
    await client.dispose();
  });

  it('keeps one held turn across a reconnect: a blip neither lands nor splits it', async () => {
    const doc = await openDoc();
    const graph = doc.getPages()[0]!.sceneGraph;
    const release = attachAgentTurnLifecycle(doc);
    reportAgentTurn(doc, 'run-1', 'running', 'live');
    const first = await connect(doc, 'user-1');
    const head = { seq: 6, hash: digest('a') };
    rows(doc, first.socket, head)(await peerRectUpdate(doc, 'hero'));
    await first.client.dispose();
    expect(doc.undo.undoEntries()).toHaveLength(0);
    await doc.undo.undoAsync();
    expect(graph.getNode('hero')).toBeDefined();

    const second = await connect(doc, 'user-1');
    rows(doc, second.socket)(await peerRectUpdate(doc, 'footer'));
    reportAgentTurn(doc, 'run-1', 'ended', 'live');
    await landed(doc, 1);
    await doc.undo.undoAsync();
    expect(graph.getNode('hero')).toBeUndefined();
    expect(graph.getNode('footer')).toBeUndefined();
    release();
    await second.client.dispose();
  });

  it('takes a turn undone outside history out of Cmd+Z, never reaching an older edit', async () => {
    const doc = await openDoc();
    const graph = doc.getPages()[0]!.sceneGraph;
    await doc.atomic('Older', () => {
      graph.addNode({ ...createNode('rect', {}), id: 'older' });
    });
    const { client, socket } = await connect(doc, 'user-1');
    const row = rows(doc, socket);
    const bytes = await peerRectUpdate(doc, 'hero');
    row(bytes);
    expect(labels(doc)).toEqual(['Older', 'Agent']);
    // The server's Undo turn arrives as a user-authored row.
    const peer = await WorkspaceDoc.createEphemeralFromSnapshot(doc.captureSnapshot());
    const before = Y.encodeStateVector(peer.ydoc);
    peer.ydoc.transact(() => peer.getPages()[0]!.sceneGraph.removeNode('hero'), 'peer');
    const compensation = Y.encodeStateAsUpdate(peer.ydoc, before);
    await peer.destroy();
    row(compensation, { kind: 'user' });
    forgetAgentTurn(doc, 'run-1');
    expect(labels(doc)).toEqual(['Older']);
    await doc.undo.undoAsync();
    expect(graph.getNode('older')).toBeUndefined();
    await client.dispose();
  });

  it('lands a turn when its last lifecycle source goes', async () => {
    const doc = await openDoc();
    const release = attachAgentTurnLifecycle(doc);
    reportAgentTurn(doc, 'run-1', 'running', 'live');
    const { client, socket } = await connect(doc, 'user-1');
    rows(doc, socket)(await peerRectUpdate(doc, 'hero'));
    expect(doc.undo.undoEntries()).toHaveLength(0);
    release();
    expect(doc.undo.undoEntries()).toHaveLength(1);
    await client.dispose();
  });
});

describe('a large live write', () => {
  it('lands the agent row above a user edit made between its parts', async () => {
    const doc = await openDoc();
    const graph = doc.getPages()[0]!.sceneGraph;
    await doc.atomic('Setup', () => {
      graph.addNode({ ...createNode('rect', {}), id: 'existing', name: 'Before' });
    });
    expect(graph.getNode('existing')?.name).toBe('Before');
    doc.undo.history.clear();
    const bytes = await largePeerInsert(doc, (peer) => {
      peer.updateNode('existing', { name: 'Agent' });
    });
    const fetch = replayServer(bytes, { author: AGENT_FOR_USER_1, inline: false });
    const { client, head, socket } = await connect(doc, 'user-1', fetch);
    const observed = observeFirstReplayPart(doc);
    const applied = deferred<void>();
    const stopHead = head.store.subscribe(() => {
      if (head.store.getSnapshot().serverSequence === 6) applied.resolve();
    });
    try {
      socket.message(replayHead(doc.id, bytes));
      expect(await observed.firstPart).toBeLessThan(600);
      expect(graph.getNode('existing')?.name).toBe('Agent');
      expect(doc.undo.undoEntries()).toHaveLength(0);
      await doc.atomic('Rename', () => {
        graph.updateNode('existing', { name: 'Mine' });
      });
      await applied.promise;

      expect(doc.undo.undoEntries()).toHaveLength(2);
      expect(doc.undo.peekUndoLabel()).toBe('Agent');
      // The rename is newer than the agent's: it stays.
      await doc.undo.undoAsync();
      expect(graph.getNode('existing')?.name).toBe('Mine');
      expect(graph.getAllNodes().size).toBe(1);
      await doc.undo.undoAsync();
      expect(graph.getNode('existing')?.name).toBe('Before');
      await doc.undo.redoAsync();
      await doc.undo.redoAsync();
      expect(graph.getNode('existing')?.name).toBe('Mine');
      expect(graph.getAllNodes().size).toBe(601);
    } finally {
      stopHead();
      observed.dispose();
      await client.dispose();
    }
  });

  it('integrates an HTTP replay in parts without publishing its head or undo early', async () => {
    const doc = await openDoc();
    const bytes = await largePeerInsert(doc);
    expect(bytes.byteLength).toBeGreaterThan(64 * 1024);
    const fetch = replayServer(bytes, { author: AGENT_FOR_USER_1, inline: false });
    const { client, head, socket } = await connect(doc, 'user-1', fetch);
    const graph = doc.getPages()[0]!.sceneGraph;
    const observed = observeFirstReplayPart(doc);
    const activity: string[] = [];
    const stopActivity = subscribeWorkspaceCanonicalActivity(doc, (event) => {
      activity.push(`${event.phase}:${event.serverSequence}`);
    });
    const frame = replayHead(doc.id, bytes);
    try {
      socket.message(frame);
      expect(await observed.firstPart).toBeLessThan(600);
      expect(head.store.getSnapshot().serverSequence).toBe(5);
      expect(doc.undo.undoEntries()).toHaveLength(0);

      socket.message(frame);
      expect(head.store.getSnapshot().serverSequence).toBe(5);
      await vi.waitFor(() =>
        expect(head.store.getSnapshot().serverSequence).toBe(6),
      );

      expect(fetch).toHaveBeenCalledTimes(2);
      expect(activity).toEqual(['before:6', 'applied:6']);
      expect(graph.getAllNodes().size).toBe(600);
      expect(doc.undo.undoEntries()).toHaveLength(1);
      expect(doc.undo.peekUndoLabel()).toBe('Agent');
      await doc.undo.undoAsync();
      expect(graph.getAllNodes().size).toBe(0);
      await doc.undo.redoAsync();
      expect(graph.getAllNodes().size).toBe(600);
    } finally {
      stopActivity();
      observed.dispose();
      await client.dispose();
    }
  });

  it('aborts the old replay on socket loss and reconnects from the complete verified row', async () => {
    const doc = await openDoc();
    const bytes = await largePeerInsert(doc);
    const fetch = replayServer(bytes, { author: AGENT_FOR_USER_1, inline: false });
    const { client, head, socket } = await connect(doc, 'user-1', fetch);
    const graph = doc.getPages()[0]!.sceneGraph;
    const observed = observeFirstReplayPart(doc);
    const frame = replayHead(doc.id, bytes);
    const helloFrames = () =>
      socket.sent
        .map((data) => JSON.parse(data))
        .filter((message) => message.kind === 'hello');
    try {
      socket.message(frame);
      expect(await observed.firstPart).toBeLessThan(600);
      const updatesBeforeLoss = socket.updateFrames().length;
      socket.serverClose();
      expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);

      const reconnect = client.retryConnection();
      reconnect.catch(() => {});
      socket.open();
      expect(helloFrames()).toHaveLength(1);
      expect(head.store.getSnapshot().serverSequence).toBe(5);
      await vi.waitFor(() => expect(helloFrames()).toHaveLength(2));
      expect(helloFrames().at(-1)).toMatchObject({
        cursor: { generation: 3, serverSeq: 6, stateHash: frame.stateHash },
        stateVector: toBase64(Y.encodeStateVector(doc.ydoc)),
      });
      expect(graph.getAllNodes().size).toBe(600);
      expect(doc.undo.undoEntries()).toHaveLength(1);
      doc.ydoc.transact(
        () => doc.ydoc.getMap('meta').set('while-reconnecting', 1),
        doc,
      );
      expect(socket.updateFrames()).toHaveLength(updatesBeforeLoss);
      socket.message({
        kind: 'missingUpdates',
        documentId: doc.id,
        generation: 3,
        access: 'editor',
        currentServerSeq: 6,
        stateHash: frame.stateHash,
        updates: [],
      });
      await reconnect;
      expect(socket.updateFrames()).toHaveLength(updatesBeforeLoss + 1);
      expect(fetch).toHaveBeenCalledTimes(2);
    } finally {
      observed.dispose();
      await client.dispose();
    }
  });

  it('settles an accepted replay row before disposing its connection', async () => {
    const doc = await openDoc();
    const bytes = await largePeerInsert(doc);
    const fetch = replayServer(bytes, { author: AGENT_FOR_USER_1, inline: false });
    const { client, head, socket } = await connect(doc, 'user-1', fetch);
    const graph = doc.getPages()[0]!.sceneGraph;
    const observed = observeFirstReplayPart(doc);
    const activity: string[] = [];
    const stopActivity = subscribeWorkspaceCanonicalActivity(doc, (event) => {
      activity.push(`${event.phase}:${event.serverSequence}`);
    });
    const frame = replayHead(doc.id, bytes);
    try {
      socket.message(frame);
      expect(await observed.firstPart).toBeLessThan(600);
      expect(head.store.getSnapshot().serverSequence).toBe(5);

      const closing = client.dispose();
      const alsoClosing = client.dispose();
      expect(alsoClosing).toBe(closing);
      await Promise.all([closing, alsoClosing]);

      expect(socket.readyState).toBe(3);
      expect(graph.getAllNodes().size).toBe(600);
      expect(head.store.getSnapshot()).toMatchObject({
        serverSequence: 6,
        stateHash: frame.stateHash,
        connectivity: 'offline',
      });
      expect(activity).toEqual(['before:6', 'applied:6']);
      expect(doc.undo.undoEntries()).toHaveLength(1);
      await doc.undo.undoAsync();
      expect(graph.getAllNodes().size).toBe(0);
    } finally {
      stopActivity();
      observed.dispose();
      await client.dispose();
    }
  });

  it('keeps access revoked when a kick arrives during an HTTP replay', async () => {
    const doc = await openDoc();
    const bytes = await largePeerInsert(doc);
    const fetch = replayServer(bytes, { author: AGENT_FOR_USER_1, inline: false });
    const { client, head, socket } = await connect(doc, 'user-1', fetch);
    const observed = observeFirstReplayPart(doc);
    try {
      socket.message(replayHead(doc.id, bytes));
      expect(await observed.firstPart).toBeLessThan(600);
      socket.message({
        kind: 'kicked',
        documentId: doc.id,
        generation: 3,
        reason: 'forbidden',
      });
      // The accepted row keeps integrating in its parts; the stop follows it.
      expect(doc.getPages()[0]!.sceneGraph.getAllNodes().size).toBeLessThan(600);
      await vi.waitFor(() =>
        expect(head.store.getSnapshot()).toMatchObject({
          serverSequence: 6,
          connectivity: 'revoked',
        }),
      );
      expect(doc.getPages()[0]!.sceneGraph.getAllNodes().size).toBe(600);
      expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    } finally {
      observed.dispose();
      await client.dispose();
    }
  });

  it('holds a late upload receipt until its HTTP replay has settled', async () => {
    const doc = await openDoc();
    type Upload = NonNullable<WorkspaceRealtimeClientOptions['enqueueLargeUpdate']>;
    const upload = deferred<Awaited<ReturnType<Upload>>>();
    const enqueueLargeUpdate = vi.fn<Upload>(() => upload.promise);
    let startReplay: (() => void) | undefined;
    const setTimer = (callback: () => void, delayMs: number) => {
      if (delayMs === 10_000) startReplay = callback;
      return () => {
        if (startReplay === callback) startReplay = undefined;
      };
    };
    const fetch = vi.fn<typeof globalThis.fetch>((input, init) => {
      const { bytes, updateId } = enqueueLargeUpdate.mock.calls[0]![0];
      return replayServer(bytes, { inline: false, updateId })(input, init);
    });
    const { client, head, socket } = await connect(doc, 'user-1', fetch, {
      enqueueLargeUpdate,
      setTimer,
    });
    const applying = deferred<void>();
    let replayObserved = false;
    const stop = subscribeWorkspaceCanonicalActivity(doc, (event) => {
      if (event.phase === 'before') {
        replayObserved = true;
        applying.resolve();
      }
    });
    const now = performance.now.bind(performance);
    let taskTime = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => {
      if (replayObserved) taskTime += 5;
      return now() + taskTime;
    });
    try {
      doc.ydoc.transact(
        () => doc.ydoc.getMap('meta').set('large', new Uint8Array(1_500_001)),
        doc,
      );
      const { bytes, updateId } = enqueueLargeUpdate.mock.calls[0]![0];
      const frame = replayHead(doc.id, bytes);
      socket.message(frame);
      expect(fetch).not.toHaveBeenCalled();
      expect(startReplay).toBeDefined();
      startReplay!();
      await applying.promise;
      upload.resolve({
        generation: 3,
        serverSeq: 6,
        stateHash: frame.stateHash,
        updateId,
      });
      await Promise.resolve();
      expect(head.store.getSnapshot().serverSequence).toBe(5);
      await vi.waitFor(() =>
        expect(head.store.getSnapshot().serverSequence).toBe(6),
      );
      expect(fetch).toHaveBeenCalledTimes(2);
    } finally {
      stop();
      clock.mockRestore();
      await client.dispose();
    }
  });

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

describe('a stop that waits for a parted write', () => {
  const kinds = (socket: FakeSocket) =>
    socket.sent.map((value) => (JSON.parse(value) as { kind: string }).kind);
  const acceptedFrame = (doc: WorkspaceDoc, serverSeq: number, stateHash: string) => {
    const stateVector = Y.encodeStateVector(doc.ydoc);
    return {
      kind: 'accepted',
      documentId: doc.id,
      access: 'editor',
      generation: 3,
      currentServerSeq: serverSeq,
      stateHash,
      snapshotUpdateDigest: `sha256:${sha256(Y.encodeStateAsUpdate(doc.ydoc))}`,
      stateVector: toBase64(stateVector),
      sync: toBase64(Y.encodeStateAsUpdate(doc.ydoc, stateVector)),
    };
  };
  const stopFrames = {
    kicked: (doc: WorkspaceDoc) => ({
      kind: 'kicked',
      documentId: doc.id,
      generation: 3,
      reason: 'forbidden',
    }),
    rejected: () => ({ kind: 'rejected', reason: 'forbidden' }),
  } as const;

  /** A client whose every connection gets a socket of its own. */
  async function reconnectable(
    doc: WorkspaceDoc,
    options?: Pick<
      WorkspaceRealtimeClientOptions,
      'reauthorizeWebSocketProtocols' | 'setTimer'
    >,
  ) {
    const sockets: FakeSocket[] = [];
    const head = createWorkspaceHeadController(doc.id);
    const client = createWorkspaceRealtimeClient({
      ...options,
      document: doc,
      endpoint: 'wss://crystal.test/realtime/workspace',
      webSocketProtocols: ['crystal-workspace-v2', 'csrf-proof'],
      head,
      webSocketFactory: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
      scheduleReconnect: () => () => undefined,
      currentUserId: () => 'user-1',
    });
    const started = client.start();
    sockets[0]!.open();
    sockets[0]!.message(acceptedFrame(doc, 5, digest('a')));
    await started;
    return { client, head, sockets };
  }

  /** Starts a large live write and answers once its first part has landed. */
  async function midIntegration(
    doc: WorkspaceDoc,
    socket: FakeSocket,
    author?: unknown,
  ) {
    const bytes = await largePeerInsert(doc);
    const observed = observeFirstReplayPart(doc);
    const frame = inlineHead(doc, bytes, author);
    socket.message(frame);
    expect(await observed.firstPart).toBeLessThan(600);
    return { frame, observed };
  }

  const allNodes = (doc: WorkspaceDoc) =>
    doc.getPages()[0]!.sceneGraph.getAllNodes().size;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it.each(['kicked', 'rejected'] as const)(
    'leaves a connection opened meanwhile alone when the old socket was told to stop (%s)',
    async (kind) => {
      const doc = await openDoc();
      const { client, head, sockets } = await reconnectable(doc);
      const { frame, observed } = await midIntegration(doc, sockets[0]!);
      try {
        sockets[0]!.message(stopFrames[kind](doc));
        const reconnected = client.retryConnection();
        expect(sockets).toHaveLength(2);
        sockets[1]!.open();
        await vi.waitFor(() => expect(allNodes(doc)).toBe(600));
        await vi.waitFor(() => expect(kinds(sockets[1]!)).toContain('hello'));
        await settle();

        // The stop belonged to the old socket: the new one stays open.
        expect(sockets[0]!.readyState).toBe(3);
        expect(sockets[1]!.readyState).toBe(1);
        expect(head.store.getSnapshot().connectivity).not.toBe('revoked');
        sockets[1]!.message(acceptedFrame(doc, 6, frame.stateHash));
        await reconnected;
        expect(head.store.getSnapshot()).toMatchObject({
          serverSequence: 6,
          connectivity: 'online',
        });

        // A stop the new connection is told takes effect at once.
        sockets[1]!.message(stopFrames[kind](doc));
        expect(sockets[1]!.readyState).toBe(3);
        expect(head.store.getSnapshot().connectivity).toBe('revoked');
      } finally {
        observed.dispose();
        await client.dispose();
      }
    },
  );

  it('takes effect once, after the write, when a second stop follows the first', async () => {
    const doc = await openDoc();
    const { client, head, sockets } = await reconnectable(doc);
    const { observed } = await midIntegration(doc, sockets[0]!);
    try {
      sockets[0]!.message(stopFrames.kicked(doc));
      sockets[0]!.message(stopFrames.rejected());
      expect(allNodes(doc)).toBeLessThan(600);
      await vi.waitFor(() =>
        expect(head.store.getSnapshot()).toMatchObject({
          serverSequence: 6,
          connectivity: 'revoked',
        }),
      );
      expect(allNodes(doc)).toBe(600);
      expect(sockets[0]!.readyState).toBe(3);
      expect(sockets).toHaveLength(1);
    } finally {
      observed.dispose();
      await client.dispose();
    }
  });

  it.each(['unauthenticated', 'forbidden'] as const)(
    'still stops on a kick (%s) when the write it waits for fails',
    async (reason) => {
      const doc = await openDoc();
      const reauthorize = vi.fn(async () => null);
      const { client, head, sockets } = await reconnectable(doc, {
        reauthorizeWebSocketProtocols: reauthorize,
      });
      const { observed } = await midIntegration(doc, sockets[0]!);
      try {
        sockets[0]!.message({ ...stopFrames.kicked(doc), reason });
        // Destroying the document stops the write and rejects it.
        await doc.destroy();
        await vi.waitFor(() =>
          expect(head.store.getSnapshot().connectivity).toBe('revoked'),
        );
        if (reason === 'unauthenticated') {
          expect(reauthorize).toHaveBeenCalledWith([
            'crystal-workspace-v2',
            'csrf-proof',
          ]);
          expect(head.store.getSnapshot().syncFailure).toBe('session-ended');
        } else expect(reauthorize).not.toHaveBeenCalled();
        expect(sockets).toHaveLength(1);
      } finally {
        observed.dispose();
        await client.dispose();
      }
    },
  );

  it('closes once the rest of the write has landed, and a reopen syncs only after it', async () => {
    const doc = await openDoc();
    const { client, head, sockets } = await reconnectable(doc);
    const { observed } = await midIntegration(doc, sockets[0]!);
    try {
      const closing = client.dispose();
      await Promise.resolve();
      await Promise.resolve();
      // Closing does not integrate the rest in its own task.
      expect(allNodes(doc)).toBeLessThan(600);
      // The same pooled document, reopened while it closes: its state
      // vector is sent only once the closing client's write has landed.
      const socket = new FakeSocket();
      const reopened = createWorkspaceRealtimeClient({
        document: doc,
        endpoint: 'wss://crystal.test/realtime/workspace',
        webSocketProtocols: ['crystal-workspace-v2', 'csrf-proof'],
        head: createWorkspaceHeadController(doc.id),
        webSocketFactory: () => socket,
        scheduleReconnect: () => () => undefined,
        currentUserId: () => 'user-1',
      });
      reopened.start().catch(() => {});
      socket.open();
      expect(kinds(socket)).not.toContain('hello');
      await closing;
      expect(allNodes(doc)).toBe(600);
      expect(head.store.getSnapshot().serverSequence).toBe(6);
      await vi.waitFor(() => expect(kinds(socket)).toContain('hello'));
      const hello = socket.sent
        .map((value) => JSON.parse(value) as { kind: string; stateVector?: string })
        .find((message) => message.kind === 'hello')!;
      expect(hello.stateVector).toBe(toBase64(Y.encodeStateVector(doc.ydoc)));
      await reopened.dispose();
    } finally {
      observed.dispose();
    }
  });

  it('closes without rejecting when the write it finishes fails', async () => {
    const doc = await openDoc();
    const { client, sockets } = await reconnectable(doc);
    const { observed } = await midIntegration(doc, sockets[0]!);
    const report = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const closing = client.dispose();
      const destroying = doc.destroy();
      await expect(closing).resolves.toBeUndefined();
      await destroying;
    } finally {
      report.mockRestore();
      observed.dispose();
    }
  });

  it('sends hello only once every write has ended, even when another owner fails, and bounds that wait', async () => {
    const doc = await openDoc();
    const timers = new Map<() => void, number>();
    const { client, sockets } = await reconnectable(doc, {
      setTimer: (callback, delayMs) => {
        timers.set(callback, delayMs);
        return () => timers.delete(callback);
      },
    });
    const failing = deferred<void>();
    const slow = deferred<void>();
    const failed = failing.promise.then(() => {
      throw new Error('another owner failed');
    });
    failed.catch(() => {});
    trackWorkspaceWrite(doc, failed);
    trackWorkspaceWrite(doc, slow.promise);
    try {
      sockets[0]!.serverClose();
      const reconnected = client.retryConnection();
      reconnected.catch(() => {});
      sockets[1]!.open();
      expect([...timers.values()]).toContain(60_000);
      failing.resolve();
      await settle();
      // Another owner's failure neither fails this socket nor sends hello
      // while a write is still integrating.
      expect(kinds(sockets[1]!)).not.toContain('hello');
      expect(sockets[1]!.readyState).toBe(1);
      slow.resolve();
      await vi.waitFor(() => expect(kinds(sockets[1]!)).toContain('hello'));
      expect([...timers.values()]).not.toContain(60_000);
    } finally {
      await client.dispose();
    }
  });

  it('retries a socket whose hello waited too long for the document', async () => {
    const doc = await openDoc();
    const timers = new Map<() => void, number>();
    const { client, sockets } = await reconnectable(doc, {
      setTimer: (callback, delayMs) => {
        timers.set(callback, delayMs);
        return () => timers.delete(callback);
      },
    });
    const never = deferred<void>();
    trackWorkspaceWrite(doc, never.promise);
    try {
      sockets[0]!.serverClose();
      const reconnected = client.retryConnection();
      reconnected.catch(() => {});
      sockets[1]!.open();
      const [expire] = [...timers].find(([, delay]) => delay === 60_000)!;
      expire();
      expect(sockets[1]!.readyState).toBe(3);
      expect(kinds(sockets[1]!)).not.toContain('hello');
    } finally {
      never.resolve();
      await client.dispose();
    }
  });

  it('does not time out a reconnect whose hello waits for the write', async () => {
    const doc = await openDoc();
    const timers = new Map<() => void, number>();
    const { client, sockets } = await reconnectable(doc, {
      setTimer: (callback, delayMs) => {
        timers.set(callback, delayMs);
        return () => timers.delete(callback);
      },
    });
    const { observed } = await midIntegration(doc, sockets[0]!);
    try {
      sockets[0]!.serverClose();
      const reconnected = client.retryConnection();
      reconnected.catch(() => {});
      sockets[1]!.open();
      expect(allNodes(doc)).toBeLessThan(600);
      // Only the document is being waited for, not the server.
      expect([...timers.values()]).not.toContain(20_000);
      await vi.waitFor(() => expect(kinds(sockets[1]!)).toContain('hello'));
      expect(sockets[1]!.readyState).toBe(1);
    } finally {
      observed.dispose();
      await client.dispose();
    }
  });

  it('lands the undo entry of an own-agent write that stopped midway as far as it got', async () => {
    const doc = await openDoc();
    doc.undo.history.clear();
    const { client, head, sockets } = await reconnectable(doc);
    const report = vi.spyOn(console, 'error').mockImplementation(() => {});
    partFault.fail = () => allNodes(doc) > 0;
    const { frame, observed } = await midIntegration(
      doc,
      sockets[0]!,
      AGENT_FOR_USER_1,
    );
    try {
      await vi.waitFor(() =>
        expect(head.store.getSnapshot().connectivity).toBe('failed'),
      );
      const partial = allNodes(doc);
      expect(partial).toBeGreaterThan(0);
      expect(partial).toBeLessThan(600);
      // No hold stays open: what landed is undoable at once.
      expect(doc.undo.undoEntries()).toHaveLength(1);

      const reconnected = client.retryConnection();
      sockets.at(-1)!.open();
      await vi.waitFor(() => expect(kinds(sockets.at(-1)!)).toContain('hello'));
      sockets.at(-1)!.message({
        kind: 'missingUpdates',
        documentId: doc.id,
        access: 'editor',
        generation: 3,
        currentServerSeq: 6,
        stateHash: frame.stateHash,
        updates: [
          {
            documentId: doc.id,
            generation: 3,
            updateId: frame.updateId,
            update: frame.update,
            serverSeq: 6,
            stateHash: frame.stateHash,
            author: AGENT_FOR_USER_1,
          },
        ],
      });
      await reconnected;
      expect(allNodes(doc)).toBe(600);
      // The replay's remaining writes join the same run's step.
      expect(doc.undo.undoEntries()).toHaveLength(1);
      await doc.undo.undoAsync();
      expect(allNodes(doc)).toBe(0);
    } finally {
      partFault.fail = null;
      report.mockRestore();
      observed.dispose();
      await client.dispose();
    }
  });

  it('does not revoke a client disposed while its stop waits for the write', async () => {
    const doc = await openDoc();
    const { client, head, sockets } = await reconnectable(doc);
    const { observed } = await midIntegration(doc, sockets[0]!);
    try {
      sockets[0]!.message(stopFrames.kicked(doc));
      await client.dispose();
      await settle();
      expect(allNodes(doc)).toBe(600);
      expect(head.store.getSnapshot()).toMatchObject({
        serverSequence: 6,
        connectivity: 'offline',
      });
    } finally {
      observed.dispose();
    }
  });
});
