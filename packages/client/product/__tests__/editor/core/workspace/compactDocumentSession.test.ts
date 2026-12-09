import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceDoc } from '@repo/workspace';
import {
  openCompactDocumentSession,
  type CompactDocumentSession,
} from '@/features/editor/core/workspace/compactDocumentSession';
import type { CompactSnapshotLoad } from '@/features/editor/core/workspace/compactRealtimeClient';
import { subscribeWorkspaceCanonicalActivity } from '@/features/editor/core/workspace/workspaceCanonicalActivity';
import { createWorkspaceHeadController } from '@/features/editor/core/workspace/workspaceHead';
import {
  DOC,
  ENDPOINT,
  FakeServer,
  FakeSocket,
  serverWithWorkspace,
} from './_compactFakeServer';

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const until = async (check: () => boolean) =>
  vi.waitFor(() => expect(check()).toBe(true));
const rect = (id: string, x = 0) => ({
  ...createTestNode('rect', {
    transform: { x, y: 0, width: 10, height: 10, rotation: 0 },
  }),
  id,
  name: id,
});

const sessions: CompactDocumentSession[] = [];
const documents: WorkspaceDoc[] = [];
afterEach(async () => {
  await Promise.all(sessions.splice(0).map((session) => session.dispose()));
  await Promise.all(documents.splice(0).map((doc) => doc.destroy()));
});

async function open(
  server: FakeServer,
  cacheKey: string,
  extra: {
    reopenFrom?: CompactSnapshotLoad | null;
  } = {},
) {
  const head = createWorkspaceHeadController(DOC);
  const replaced: CompactSnapshotLoad[] = [];
  const onFormatMismatch = vi.fn();
  const protocols: (readonly string[])[] = [];
  const sockets: FakeSocket[] = [];
  const session = await openCompactDocumentSession({
    documentId: DOC,
    cacheKey,
    endpoint: ENDPOINT,
    webSocketProtocols: ['crystal-workspace-v3', 'proof'],
    fetch: server.fetch,
    head,
    openDocument: (input) => WorkspaceDoc.open(input),
    reopenFrom: extra.reopenFrom ?? null,
    onFormatMismatch,
    onReplace: (load) => replaced.push(load),
    clientOptions: {
      webSocketFactory: (_endpoint, offered) => {
        protocols.push(offered);
        const socket = new FakeSocket(server);
        sockets.push(socket);
        return socket;
      },
      reconnectBackoff: {
        schedule: (reconnect) => {
          queueMicrotask(reconnect);
          return () => undefined;
        },
        reset: () => undefined,
      },
      gapReplayDelayMs: 0,
    },
  });
  sessions.push(session);
  return { session, head, replaced, onFormatMismatch, protocols, sockets };
}

/** Close a session and its document the way the editor does (session first). */
async function close(session: CompactDocumentSession, doc: WorkspaceDoc) {
  sessions.splice(sessions.indexOf(session), 1);
  await session.dispose();
  await doc.destroy();
  await new Promise((resolve) => setTimeout(resolve, 150));
}

const snapshotFetches = (server: FakeServer) =>
  server.fetch.mock.calls.filter(([url]) => String(url).includes('/snapshot'))
    .length;

describe('compact document session', () => {
  it.each(['inline', 'coalesced', 'mixed'] as const)(
    'preserves %s live agent attribution and silently resumes without an echo or undo entry',
    async (delivery) => {
      const { server, pageId } = await serverWithWorkspace();
      server.inlineHeads = delivery === 'inline';
      const a = await open(server, crypto.randomUUID());
      const doc = await a.session.document;
      documents.push(doc);
      await a.session.connect();
      const author = {
        kind: 'agent' as const,
        runId: 'turn',
        onBehalfOf: 'user',
      };
      const nodeName = () =>
        doc.getPage(pageId)!.sceneGraph.getNode('server-node')?.name;
      const rename = (name: string, who = author) =>
        server.commit(
          {
            opId: name.replaceAll(' ', '-'),
            baseSeq: server.seq,
            ops: [
              {
                op: 'set',
                kind: 'node',
                id: 'server-node',
                key: 'sys:name',
                value: name,
              },
            ],
          },
          who,
        );
      const kinds: string[] = [];
      const stopScene = doc
        .getPage(pageId)!
        .sceneGraph.subscribeAll(
          (_dirty, batch) => kinds.push(batch.source.kind),
          { causal: true },
        );
      const observed: unknown[] = [];
      const stop = subscribeWorkspaceCanonicalActivity(doc, (event) => {
        if (event.author?.kind !== 'agent') return;
        observed.push([
          event.phase,
          nodeName(),
          event.delivery,
          event.serverSequence,
          event.author,
          event.targets,
        ]);
      });
      try {
        const initial = nodeName();
        server.broadcastHeads = delivery !== 'coalesced';
        const first = rename('First');
        server.broadcastHeads = true;
        server.inlineHeads = delivery !== 'coalesced';
        const second = rename('Second');
        await until(() => nodeName() === 'Second');
        const target = { pageId, nodeId: 'server-node' };
        expect(observed).toEqual([
          ['before', initial, 'live', first.seq, author, undefined],
          [
            'applied',
            'First',
            'live',
            first.seq,
            author,
            expect.arrayContaining([target]),
          ],
          ['before', 'First', 'live', second.seq, author, undefined],
          [
            'applied',
            'Second',
            'live',
            second.seq,
            author,
            expect.arrayContaining([target]),
          ],
        ]);
        a.sockets.at(-1)!.close(1006);
        rename('Missed', { ...author, onBehalfOf: 'other-user' });
        await until(() => nodeName() === 'Missed');
        expect(observed).toHaveLength(4);
        expect(doc.undo.undoEntries()).toHaveLength(0);
        expect(doc.compactDocument!.pendingBatches).toEqual([]);
        expect(server.batchFrames).toEqual([]);
        expect(kinds).toEqual(['agent', 'agent', 'agent']);
        expect(doc.undo.canRedo()).toBe(false);
      } finally {
        stop();
        stopScene();
      }
    },
  );

  it.each(['undo', 'redo'] as const)(
    'preserves an agent rename when user %s is pending',
    async (pending) => {
      const { server, pageId } = await serverWithWorkspace();
      const { session } = await open(server, crypto.randomUUID());
      const doc = await session.document;
      documents.push(doc);
      await session.connect();
      const graph = doc.getPage(pageId)!.sceneGraph;
      await doc.atomic('Edit section', () => {
        graph.addNode(rect('user-rect'));
        graph.updateNode('server-node', { name: 'Mine' });
      });
      await until(() => doc.compactDocument!.pendingBatches.length === 0);
      if (pending === 'redo') {
        await doc.undo.undoAsync();
        await until(() => doc.compactDocument!.pendingBatches.length === 0);
      }
      const sent = server.batchFrames.length;
      expect(sent).toBeGreaterThan(0);
      server.commit(
        {
          opId: 'agent-rename',
          baseSeq: server.seq,
          ops: [
            {
              op: 'set',
              kind: 'node',
              id: 'server-node',
              key: 'sys:name',
              value: 'Agent',
            },
          ],
        },
        { kind: 'agent', runId: 'turn', onBehalfOf: 'user' },
      );
      const name = () => graph.getNode('server-node')?.name;
      await until(() => name() === 'Agent');
      expect(server.batchFrames).toHaveLength(sent);
      if (pending === 'undo') {
        expect(doc.undo.peekUndoLabel()).toBe('Edit section');
        await doc.undo.undoAsync();
        await until(() => doc.compactDocument!.pendingBatches.length === 0);
      }
      expect(doc.undo.canUndo()).toBe(false);
      expect(doc.undo.peekRedoLabel()).toBe('Edit section');
      expect(name()).toBe('Agent');
      expect(graph.getNode('user-rect')).toBeUndefined();
      await doc.undo.redoAsync();
      await until(() => doc.compactDocument!.pendingBatches.length === 0);
      expect(name()).toBe('Agent');
      expect(graph.getNode('user-rect')).toBeDefined();
      expect(server.state.get('node', 'server-node', 'sys:name')).toBe('Agent');
    },
  );

  it('hands over a hydrated document before acquisition cancellation can strand it', async () => {
    const { server } = await serverWithWorkspace();
    const controller = new AbortController();
    let releaseDocument!: (doc: WorkspaceDoc) => void;
    const opening = new Promise<WorkspaceDoc>((resolve) => {
      releaseDocument = resolve;
    });
    let hydrated: WorkspaceDoc | undefined;
    const session = await openCompactDocumentSession({
      documentId: DOC,
      cacheKey: crypto.randomUUID(),
      signal: controller.signal,
      endpoint: ENDPOINT,
      webSocketProtocols: ['crystal-workspace-v3', 'proof'],
      fetch: server.fetch,
      head: createWorkspaceHeadController(DOC),
      openDocument: (input) => {
        void WorkspaceDoc.createEphemeral(input).then((doc) => {
          hydrated = doc;
        });
        return opening;
      },
      onFormatMismatch: () => undefined,
      onReplace: () => undefined,
      clientOptions: { webSocketFactory: () => new FakeSocket(server) },
    });
    sessions.push(session);
    await until(() => hydrated !== undefined);
    documents.push(hydrated!);
    releaseDocument(hydrated!);
    queueMicrotask(() => controller.abort());
    await expect(session.document).resolves.toBe(hydrated);
    await session.dispose();
    expect(hydrated!.ydoc.isDestroyed).toBe(false);
  });

  it('keeps retirement pending until an aborted hydration destroys its late document', async () => {
    const { server } = await serverWithWorkspace();
    const controller = new AbortController();
    let releaseHydration!: () => void;
    const hydration = new Promise<void>((resolve) => {
      releaseHydration = resolve;
    });
    let lateDocument: WorkspaceDoc | undefined;
    const session = await openCompactDocumentSession({
      documentId: DOC,
      cacheKey: crypto.randomUUID(),
      signal: controller.signal,
      endpoint: ENDPOINT,
      webSocketProtocols: ['crystal-workspace-v3', 'proof'],
      fetch: server.fetch,
      head: createWorkspaceHeadController(DOC),
      openDocument: async (input) => {
        const doc = await WorkspaceDoc.createEphemeral(input);
        lateDocument = doc;
        await hydration;
        return doc;
      },
      onFormatMismatch: () => undefined,
      onReplace: () => undefined,
      clientOptions: { webSocketFactory: () => new FakeSocket(server) },
    });
    sessions.push(session);
    try {
      await until(() => lateDocument !== undefined);
      controller.abort();
      await expect(session.document).rejects.toMatchObject({
        name: 'AbortError',
      });
      expect(server.sockets.size).toBe(0);
      let retired = false;
      const retirement = session.dispose().then(() => {
        retired = true;
      });
      await flush();
      expect(retired).toBe(false);
      releaseHydration();
      await retirement;
      expect(lateDocument!.ydoc.isDestroyed).toBe(true);
    } finally {
      releaseHydration();
    }
  });

  it('opens a document this device never held from the server snapshot, resources included, never seeding', async () => {
    const { server, pageId } = await serverWithWorkspace();
    const cacheKey = crypto.randomUUID();
    const a = await open(server, cacheKey);
    const doc = await a.session.document;
    documents.push(doc);
    expect(a.protocols[0]).toEqual(['crystal-workspace-v4', 'proof']);
    expect(doc.backend).toBe('compact');
    expect(doc.getPages().map((page) => page.id)).toEqual([pageId]);
    expect(
      doc.getPage(pageId)!.sceneGraph.getNode('server-node')?.components
        .transform.x,
    ).toBe(5);
    expect(doc.getFont('font-1')?.family).toBe('Inter');

    await doc.atomic('Add', () =>
      doc.getPage(pageId)!.sceneGraph.addNode(rect('mine', 7)),
    );
    await until(() => doc.compactDocument!.pendingBatches.length === 0);
    expect(server.state.exists('node', 'mine')).toBe(true);
    await until(() => a.head.store.getSnapshot().serverSequence === server.seq);
    await close(a.session, documents.pop()!);
    expect(await WorkspaceDoc.readStoredCompactCursor(DOC, cacheKey)).toEqual({
      generation: 1,
      serverSeq: server.seq,
      stateHash: server.stateHash,
    });
  });

  it('resumes a reload by its stored cursor: no second snapshot, offline edits sent once', async () => {
    const { server, pageId } = await serverWithWorkspace();
    const cacheKey = crypto.randomUUID();
    const a = await open(server, cacheKey);
    const first = await a.session.document;
    await until(() => a.head.store.getSnapshot().connectivity === 'online');
    // The socket dies; this device edits offline, another writes meanwhile; then a reload.
    a.sockets.at(-1)!.close(1006);
    a.session.client.dispose();
    await flush();
    await first.atomic('Offline', () =>
      first.getPage(pageId)!.sceneGraph.addNode(rect('offline', 9)),
    );
    expect(first.compactDocument!.pendingBatches).toHaveLength(1);
    server.commit({
      opId: 'other-1',
      baseSeq: server.seq,
      ops: [
        {
          op: 'set',
          kind: 'page',
          id: pageId,
          key: 'sys:name',
          value: 'Theirs',
        },
      ],
    });
    await close(a.session, first);

    const b = await open(server, cacheKey);
    const reopened = await b.session.document;
    documents.push(reopened);
    expect(reopened.compactStoredCursorAtOpen?.generation).toBe(1);
    await b.session.connect();
    await until(() => reopened.compactDocument!.pendingBatches.length === 0);
    expect(snapshotFetches(server)).toBe(1);
    expect(reopened.getPage(pageId)!.name).toBe('Theirs');
    expect(server.state.exists('node', 'offline')).toBe(true);
    expect(
      server.rows.filter((row) =>
        row.batch.ops.some((op) => op.op === 'create' && op.id === 'offline'),
      ),
    ).toHaveLength(1);
  });

  it('hands a superseding snapshot to the host and reopens from it, carrying pending edits of the same generation', async () => {
    const { server, pageId } = await serverWithWorkspace();
    const cacheKey = crypto.randomUUID();
    const a = await open(server, cacheKey);
    const first = await a.session.document;
    await until(() => a.head.store.getSnapshot().connectivity === 'online');
    // The server cannot verify the cursor any more (its log was trimmed): the next hello needs a snapshot.
    server.refuseCursors = true;
    a.sockets.at(-1)!.close(1006);
    await until(() => a.replaced.length === 1);
    expect(a.replaced[0]).toMatchObject({
      sameGeneration: true,
      generation: 1,
    });

    // The host captures the last pending batches and reopens from the load.
    await first.atomic('Late', () =>
      first.getPage(pageId)!.sceneGraph.addNode(rect('late', 3)),
    );
    const load = { ...a.replaced[0]!, pending: a.session.pendingBatches() };
    await close(a.session, first);
    server.refuseCursors = false;
    const b = await open(server, cacheKey, { reopenFrom: load });
    const reopened = await b.session.document;
    documents.push(reopened);
    expect(
      reopened.getPage(pageId)!.sceneGraph.getNode('server-node'),
    ).toBeDefined();
    expect(reopened.getPage(pageId)!.sceneGraph.getNode('late')).toBeDefined();
    await b.session.connect();
    await until(() => reopened.compactDocument!.pendingBatches.length === 0);
    expect(server.state.exists('node', 'late')).toBe(true);
    expect(snapshotFetches(server)).toBe(2);
  });
});
