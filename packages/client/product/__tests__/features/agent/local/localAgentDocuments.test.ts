import { bindLocalAgentTestDocument } from './_localAgentDocument';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createWorkspaceUpdateParts, type WorkspaceDoc } from '@repo/workspace';
import type { ProgramDefinition } from '@repo/paint';
import { HostedAgentDocumentProjectionSchema } from '@repo/api-contracts';
import { CrystalProjection, fromWorkspace } from '@repo/crystal-format';
import { createTestNode } from '@repo/engine/testing';
import type { LocalAgentHost } from '@/platform';
import {
  createLocalAgentDocuments,
  hostedAgentLibraryId,
} from '@/features/agent/local/localAgentDocuments';
import {
  applyWorkspaceUpdateInParts,
  trackWorkspaceWrite,
} from '@/features/editor/core/workspace/applyWorkspaceUpdateInParts';
import {
  bindWorkspaceEditAuthority,
  createWorkspaceEditAuthority,
} from '@/features/editor/core/workspace/workspaceEditAuthority';
import { createWorkspaceHeadController } from '@/features/editor/core/workspace/workspaceHead';
import { workspaceHeadRegistry } from '@/features/editor/core/workspace/workspaceHeadRegistry';
import { bindWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';

function fakeHost() {
  let replica: Y.Doc | null = null;
  const host = {
    bindPrincipal: vi.fn(async () => {}),
    fetch: vi.fn(),
    openDocument: vi.fn(async (_id: string, snapshot: Uint8Array) => {
      replica = new Y.Doc();
      Y.applyUpdate(replica, snapshot);
    }),
    pushEditorUpdate: vi.fn(async () => {}),
    syncDocument: vi.fn(async (): Promise<Uint8Array> => {
      if (!replica)
        throw Object.assign(new Error('LOCAL_AGENT_NOT_OPEN'), {
          code: 'NOT_OPEN',
        });
      return Y.encodeStateVector(replica);
    }),
    closeDocument: vi.fn(async () => {
      replica = null;
    }),
    subscribeAgentUpdates: vi.fn<LocalAgentHost['subscribeAgentUpdates']>(
      () => () => undefined,
    ),
    handleEditorRequests: vi.fn<LocalAgentHost['handleEditorRequests']>(
      () => () => undefined,
    ),
  } satisfies LocalAgentHost;
  return host;
}

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

let doc: WorkspaceDoc;
const editors: AbortController[] = [];
const retain = (
  documents: ReturnType<typeof createLocalAgentDocuments>,
  target: WorkspaceDoc,
) => {
  const editor = new AbortController();
  editors.push(editor);
  return documents.retainEditor(target, editor.signal);
};
afterEach(() => {
  for (const editor of editors.splice(0)) editor.abort();
});
beforeEach(async () => {
  doc = await WorkspaceTesting.open({ workspaceId: 'local-doc' });
});

it('opening a local document mirrors nothing into the helper', async () => {
  const documents = createLocalAgentDocuments();
  const host = fakeHost();
  retain(documents, doc);
  documents.register(bindLocalAgentTestDocument(doc), host);
  await flush();
  expect(host.syncDocument).not.toHaveBeenCalled();
  expect(host.openDocument).not.toHaveBeenCalled();
  expect(documents.status(doc.id)).toBe('detached');
});

it('answers editor requests for a file borrowed in the background, with no canvas', async () => {
  const found: (WorkspaceDoc | undefined)[] = [];
  const documents = createLocalAgentDocuments({
    editorRequestHandler: (findDocument) => async (request) => {
      found.push(findDocument(request.documentId));
      return {
        op: 'geometry',
        boxes: [],
        textExtents: [],
        substitutedFontIds: [],
        diagnostics: [],
      };
    },
  });
  const host = fakeHost();
  // What the MCP library does for a `fileId` call: borrow, then hold it like an editor.
  documents.register(bindLocalAgentTestDocument(doc), host);
  retain(documents, doc);
  const [request] = host.handleEditorRequests.mock.calls[0]!;
  await request(
    {
      op: 'geometry',
      documentId: doc.id,
      libraryId: 'library',
      crystal: '',
      rootIds: [],
    },
    new AbortController().signal,
  );
  expect(found).toEqual([doc]);
});

it.each(['yjs', 'compact'] as const)(
  'reads the open Hosted copy without a backend request, even when sync is offline (%s)',
  async (backendKind) => {
    await doc.destroy();
    doc = await WorkspaceTesting.open({
      workspaceId: 'local-doc',
      backend: backendKind,
    });
    await flush();
    const documents = createLocalAgentDocuments({
      editorRequestHandler: () => async () => {
        throw new Error('Unexpected editor request');
      },
    });
    const host = fakeHost();
    const backend = vi.fn(async () => {
      throw new Error('Unexpected backend request');
    });
    const endpoint = 'https://crystal.test';
    bindWorkspaceDocumentRef(doc, {
      workspaceId: doc.id,
      origin: {
        kind: 'hosted',
        endpoint,
        accountId: 'user',
        sessionId: 'session',
      },
    });
    const revoke = bindWorkspaceEditAuthority(
      doc,
      createWorkspaceEditAuthority({
        authorizationVersion: 'v1',
        capabilities: { canView: true, canEdit: true },
      }),
    );
    const head = createWorkspaceHeadController(doc.id);
    const confirmed = {
      generation: 1,
      serverSequence: 2,
      stateHash: `sha256:${'a'.repeat(64)}`,
    };
    head.publishApplied(confirmed);
    const unpublish = workspaceHeadRegistry.publish(doc.id, head.store);
    retain(documents, doc);
    const unregister = documents.register(doc, host, backend);
    try {
      const [request] = host.handleEditorRequests.mock.calls[0]!;
      const scope = {
        op: 'hosted-snapshot' as const,
        documentId: doc.id,
        libraryId: hostedAgentLibraryId(endpoint),
      };
      const signal = new AbortController().signal;
      const current = await request(scope, signal);
      if (current.op !== 'hosted-snapshot')
        throw new Error('Expected a Hosted snapshot');
      expect(current.head).toEqual(confirmed);
      expect(current.document?.pages).toEqual(
        doc.getPages().map(({ id, name }) => ({ id, name })),
      );
      if (doc.compactDocument) {
        await expect(
          doc.atomic('Interrupted', async () => {
            doc.addPage('Draft');
            const draft = await request(scope, signal);
            expect(draft).toMatchObject({ op: 'hosted-snapshot', head: null });
            throw new Error('cancel');
          }),
        ).rejects.toThrow('cancel');
        expect(await request(scope, signal)).toMatchObject({
          op: 'hosted-snapshot',
          head: confirmed,
        });
      }
      head.setConnectivity('offline');
      await expect(
        request({ ...scope, knownRevision: current.revision }, signal),
      ).resolves.toEqual({
        op: 'hosted-snapshot',
        head: null,
        revision: current.revision,
        document: null,
      });
      expect(backend).not.toHaveBeenCalled();
    } finally {
      await unregister();
      unpublish();
      revoke();
    }
  },
);

it('waits for a sliced Hosted write and labels its complete document with the applied head', async () => {
  const documents = createLocalAgentDocuments({
    editorRequestHandler: () => async () => {
      throw new Error('Unexpected editor request');
    },
  });
  const host = fakeHost();
  const endpoint = 'https://crystal.test';
  bindWorkspaceDocumentRef(doc, {
    workspaceId: doc.id,
    origin: {
      kind: 'hosted',
      endpoint,
      accountId: 'user',
      sessionId: 'session',
    },
  });
  const revoke = bindWorkspaceEditAuthority(
    doc,
    createWorkspaceEditAuthority({
      authorizationVersion: 'v1',
      capabilities: { canView: true, canEdit: true },
    }),
  );
  const head = createWorkspaceHeadController(doc.id);
  const previous = {
    generation: 1,
    serverSequence: 5,
    stateHash: `sha256:${'a'.repeat(64)}`,
  };
  const next = {
    generation: 1,
    serverSequence: 6,
    stateHash: `sha256:${'b'.repeat(64)}`,
  };
  head.publishApplied(previous);
  const unpublish = workspaceHeadRegistry.publish(doc.id, head.store);
  retain(documents, doc);
  const unregister = documents.register(doc, host, vi.fn());
  const graph = doc.getPages()[0]!.sceneGraph;
  const writer = await WorkspaceTesting.openFromUpdate(
    { workspaceId: 'replica' },
    Y.encodeStateAsUpdate(doc.ydoc),
  );
  const vector = Y.encodeStateVector(writer.ydoc);
  const writerGraph = writer.getPages()[0]!.sceneGraph;
  writerGraph.batchUpdate(() => {
    for (let i = 0; i < 600; i++)
      writerGraph.addNode({ ...createTestNode('rect'), id: `agent-${i}` });
  });
  let firstPart!: () => void;
  const started = new Promise<void>((resolve) => {
    firstPart = resolve;
  });
  const now = performance.now.bind(performance);
  let firstPartObserved = false;
  const clock = vi
    .spyOn(performance, 'now')
    .mockImplementation(() => now() + (firstPartObserved ? 5 : 0));
  const stop = graph.subscribeAll(() => {
    firstPartObserved = true;
    firstPart();
  });
  const apply = applyWorkspaceUpdateInParts({
    document: doc,
    parts: createWorkspaceUpdateParts(
      doc.ydoc,
      Y.encodeStateAsUpdate(writer.ydoc, vector),
    ),
    origin: {},
    commit: next,
    applied: () => head.publishApplied(next),
  });
  try {
    await started;
    expect(graph.getAllNodes().size).toBeLessThan(600);
    expect(head.store.getSnapshot().serverSequence).toBe(5);
    const [handle] = host.handleEditorRequests.mock.calls[0]!;
    const request = {
      op: 'hosted-snapshot',
      documentId: doc.id,
      libraryId: hostedAgentLibraryId(endpoint),
    } as const;
    const abort = new AbortController();
    const reason = new Error('Hosted read cancelled');
    const rejected = expect(handle(request, abort.signal)).rejects.toBe(reason);
    await flush();
    abort.abort(reason);
    await rejected;
    expect(head.store.getSnapshot().serverSequence).toBe(5);
    const result = await handle(request, new AbortController().signal);
    expect(result).toMatchObject({ op: 'hosted-snapshot', head: next });
    if (result.op !== 'hosted-snapshot')
      throw new Error('Expected Hosted snapshot');
    expect(result.document?.nodes).toHaveLength(600);
  } finally {
    await apply.done;
    stop();
    clock.mockRestore();
    await writer.destroy();
    await unregister();
    unpublish();
    revoke();
  }
});

it('answers a Hosted read between writes an agent keeps streaming in parts, not after all of them', async () => {
  const documents = createLocalAgentDocuments({
    editorRequestHandler: () => async () => {
      throw new Error('Unexpected editor request');
    },
  });
  const host = fakeHost();
  const endpoint = 'https://crystal.test';
  bindWorkspaceDocumentRef(doc, {
    workspaceId: doc.id,
    origin: {
      kind: 'hosted',
      endpoint,
      accountId: 'user',
      sessionId: 'session',
    },
  });
  const revoke = bindWorkspaceEditAuthority(
    doc,
    createWorkspaceEditAuthority({
      authorizationVersion: 'v1',
      capabilities: { canView: true, canEdit: true },
    }),
  );
  const head = createWorkspaceHeadController(doc.id);
  const at = (serverSequence: number) => ({
    generation: 1,
    serverSequence,
    stateHash: `sha256:${serverSequence.toString(16).padStart(64, '0')}`,
  });
  head.publishApplied(at(5));
  const unpublish = workspaceHeadRegistry.publish(doc.id, head.store);
  retain(documents, doc);
  const unregister = documents.register(doc, host, vi.fn());
  const writer = await WorkspaceTesting.openFromUpdate(
    { workspaceId: 'streaming-agent' },
    Y.encodeStateAsUpdate(doc.ydoc),
  );
  const writerGraph = writer.getPages()[0]!.sceneGraph;
  const rows: Uint8Array[] = [];
  for (let row = 0; row < 12; row++) {
    const vector = Y.encodeStateVector(writer.ydoc);
    writerGraph.batchUpdate(() => {
      for (let i = 0; i < 200; i++)
        writerGraph.addNode({
          ...createTestNode('rect'),
          id: `agent-${row}-${i}`,
        });
    });
    rows.push(Y.encodeStateAsUpdate(writer.ydoc, vector));
  }
  // Like the socket's frame chain: each row starts the moment the one before it lands.
  let started = 0;
  const stream = (index: number): Promise<void> => {
    if (index >= rows.length) return Promise.resolve();
    started = index + 1;
    return applyWorkspaceUpdateInParts({
      document: doc,
      parts: createWorkspaceUpdateParts(doc.ydoc, rows[index]!),
      origin: {},
      commit: at(6 + index),
      applied: () => head.publishApplied(at(6 + index)),
    }).done.then(() => stream(index + 1));
  };
  const streaming = stream(0);
  try {
    const [handle] = host.handleEditorRequests.mock.calls[0]!;
    const result = await handle(
      {
        op: 'hosted-snapshot',
        documentId: doc.id,
        libraryId: hostedAgentLibraryId(endpoint),
      },
      new AbortController().signal,
    );
    if (result.op !== 'hosted-snapshot' || !result.head || !result.document)
      throw new Error('Expected a Hosted snapshot');
    // Bounded: it waits for the row integrating when it was asked, not the rows after it.
    expect(result.head.serverSequence).toBe(6);
    expect(started).toBeLessThan(rows.length);
    // Consistent: the document is exactly the rows its head names.
    const agentNodes = result.document.nodes.filter(([id]) =>
      id.startsWith('agent-'),
    );
    expect(agentNodes).toHaveLength(200 * (result.head.serverSequence - 5));
  } finally {
    await streaming;
    await writer.destroy();
    await unregister();
    unpublish();
    revoke();
  }
});

async function hostedSnapshot() {
  const documents = createLocalAgentDocuments({
    editorRequestHandler: () => async () => {
      throw new Error('Unexpected editor request');
    },
  });
  const host = fakeHost();
  const endpoint = 'https://crystal.test';
  bindWorkspaceDocumentRef(doc, {
    workspaceId: doc.id,
    origin: {
      kind: 'hosted',
      endpoint,
      accountId: 'user',
      sessionId: 'session',
    },
  });
  const revoke = bindWorkspaceEditAuthority(
    doc,
    createWorkspaceEditAuthority({
      authorizationVersion: 'v1',
      capabilities: { canView: true, canEdit: true },
    }),
  );
  const head = createWorkspaceHeadController(doc.id);
  head.publishApplied({
    generation: 1,
    serverSequence: 2,
    stateHash: `sha256:${'a'.repeat(64)}`,
  });
  const unpublish = workspaceHeadRegistry.publish(doc.id, head.store);
  retain(documents, doc);
  const unregister = documents.register(doc, host, vi.fn());
  try {
    const [request] = host.handleEditorRequests.mock.calls[0]!;
    const result = await request(
      {
        op: 'hosted-snapshot',
        documentId: doc.id,
        libraryId: hostedAgentLibraryId(endpoint),
      },
      new AbortController().signal,
    );
    if (result.op !== 'hosted-snapshot' || !result.document)
      throw new Error('Expected a Hosted snapshot');
    return result.document;
  } finally {
    await unregister();
    unpublish();
    revoke();
  }
}

it('answers repeated Hosted reads from one live projection and releases it with the editor', async () => {
  const attach = vi.spyOn(CrystalProjection, 'attach');
  const destroy = vi.spyOn(CrystalProjection.prototype, 'destroy');
  const documents = createLocalAgentDocuments({
    editorRequestHandler: () => async () => {
      throw new Error('Unexpected editor request');
    },
  });
  const host = fakeHost();
  const endpoint = 'https://crystal.test';
  bindWorkspaceDocumentRef(doc, {
    workspaceId: doc.id,
    origin: {
      kind: 'hosted',
      endpoint,
      accountId: 'user',
      sessionId: 'session',
    },
  });
  const revoke = bindWorkspaceEditAuthority(
    doc,
    createWorkspaceEditAuthority({
      authorizationVersion: 'v1',
      capabilities: { canView: true, canEdit: true },
    }),
  );
  retain(documents, doc);
  const unregister = documents.register(doc, host, vi.fn());
  try {
    const [request] = host.handleEditorRequests.mock.calls[0]!;
    const scope = {
      op: 'hosted-snapshot' as const,
      documentId: doc.id,
      libraryId: hostedAgentLibraryId(endpoint),
    };
    const signal = new AbortController().signal;
    const first = await request(scope, signal);
    if (first.op !== 'hosted-snapshot')
      throw new Error('Expected a Hosted snapshot');
    const graph = doc.getPages()[0]!.sceneGraph;
    await doc.atomic('add', () => {
      graph.addNode({ ...createTestNode('rect'), id: 'agent-rect' });
    });
    const second = await request(
      { ...scope, knownRevision: first.revision },
      signal,
    );
    if (second.op !== 'hosted-snapshot' || !second.document)
      throw new Error('Expected a Hosted snapshot');
    const full = fromWorkspace(doc);
    expect(new Map(second.document.nodes)).toEqual(
      new Map(Array.from(full.nodes, ([id, node]) => [id, { ...node }])),
    );
    expect(second.document.childOrder).toEqual(
      Array.from(full.childOrder, ([id, ids]) => [id, [...ids]]),
    );
    expect(attach).toHaveBeenCalledTimes(1);
  } finally {
    await unregister();
    revoke();
  }
  expect(destroy).toHaveBeenCalledTimes(1);
  attach.mockRestore();
  destroy.mockRestore();
});

it('projects no programs key for a document without programs', async () => {
  const projection = await hostedSnapshot();
  expect('programs' in projection).toBe(false);
  expect(HostedAgentDocumentProjectionSchema.parse(projection)).toEqual(
    projection,
  );
});

it('projects the document programs, and the projection passes the contract', async () => {
  const definition: ProgramDefinition = {
    id: 'glow',
    name: 'Glow',
    role: 'fill',
    source: 'half4 main(float2 p) { return half4(1); }',
    inputs: [],
  };
  doc.programs.upsert(definition);
  const projection = await hostedSnapshot();
  expect(projection.programs).toEqual([
    ['glow', expect.objectContaining({ id: 'glow', role: 'fill' })],
  ]);
  expect(HostedAgentDocumentProjectionSchema.parse(projection)).toEqual(
    projection,
  );
});

it('the AI panel mirrors the document while it shows it, and stops after when nothing used the agent', async () => {
  const documents = createLocalAgentDocuments();
  const host = fakeHost();
  retain(documents, doc);
  documents.register(bindLocalAgentTestDocument(doc), host);
  const statuses: string[] = [];
  documents.subscribe(doc.id, () => statuses.push(documents.status(doc.id)));
  const release = documents.hold(doc.id);
  await flush();
  expect(host.openDocument).toHaveBeenCalledTimes(1);
  expect(documents.status(doc.id)).toBe('in-sync');
  release();
  await flush();
  expect(host.closeDocument).toHaveBeenCalledWith(doc.id, 'library');
  expect(statuses).toEqual(['opening', 'in-sync', 'detached']);
});

it('an agent request waits for the replica and keeps the document mirrored until it closes', async () => {
  const documents = createLocalAgentDocuments();
  const host = fakeHost();
  retain(documents, doc);
  const unregister = documents.register(bindLocalAgentTestDocument(doc), host);
  const release = documents.hold(doc.id);
  await expect(documents.whenReady(doc.id)).resolves.toBeUndefined();
  release();
  await flush();
  expect(host.closeDocument).not.toHaveBeenCalled();
  unregister();
  await flush();
  expect(host.closeDocument).toHaveBeenCalledWith(doc.id, 'library');
  expect(documents.status(doc.id)).toBe('unavailable');
});

it('a request made right after the file opened waits for the first mirror instead of failing', async () => {
  const documents = createLocalAgentDocuments();
  const host = fakeHost();
  let open!: () => void;
  host.openDocument.mockImplementationOnce(
    () => new Promise<void>((resolve) => (open = resolve)),
  );
  retain(documents, doc);
  documents.register(bindLocalAgentTestDocument(doc), host);
  let ready = false;
  const waiting = documents.whenReady(doc.id).then(() => (ready = true));
  await flush();
  expect(documents.status(doc.id)).toBe('opening');
  expect(ready).toBe(false);
  open();
  await waiting;
  expect(ready).toBe(true);
});

/** An open editor whose copy waits for `begin`, as while its file is still opening. */
function openingFile() {
  const documents = createLocalAgentDocuments();
  const host = fakeHost();
  let begin!: () => void;
  documents.register(bindLocalAgentTestDocument(doc), host, undefined, {
    readyWithEditor: true,
    prepareWhen: (start) => {
      begin = start;
      return () => {};
    },
  });
  retain(documents, doc);
  return { documents, host, begin: () => begin() };
}

it('lets the AI panel and what it reads by itself wait until the file has opened', async () => {
  const { documents, host, begin } = openingFile();
  const release = documents.hold(doc.id);
  let listed = false;
  const list = documents
    .whenReady(doc.id, undefined, { mayWait: true })
    .then(() => (listed = true));
  await flush();
  expect(host.syncDocument).not.toHaveBeenCalled();
  expect(listed).toBe(false);
  begin();
  await list;
  // Somebody relies on it: the helper must not take it for an unused copy.
  expect(host.openDocument.mock.calls[0]).toEqual([
    doc.id,
    expect.any(Uint8Array),
    'library',
    undefined,
  ]);
  release();
});

it('lists the chats of a file whose picture never comes', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    const { documents, host } = openingFile();
    const list = documents.whenReady(doc.id, undefined, { mayWait: true });
    await vi.advanceTimersByTimeAsync(4_900);
    expect(host.syncDocument).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    await list;
    expect(host.openDocument).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it('starts the copy at once for a message, also after the panel asked for its chats', async () => {
  const { documents, host } = openingFile();
  documents.hold(doc.id);
  void documents.whenReady(doc.id, undefined, { mayWait: true });
  await flush();
  expect(host.syncDocument).not.toHaveBeenCalled();
  await documents.whenReady(doc.id);
  expect(host.openDocument).toHaveBeenCalledTimes(1);
});

it('refuses with the helper’s reason when the document cannot be mirrored', async () => {
  const documents = createLocalAgentDocuments();
  await expect(documents.whenReady('not-open')).rejects.toMatchObject({
    code: 'NOT_OPEN',
  });
  const tooLarge = fakeHost();
  tooLarge.openDocument.mockRejectedValue(
    Object.assign(new Error('big'), { code: 'TOO_LARGE' }),
  );
  retain(documents, doc);
  documents.register(bindLocalAgentTestDocument(doc), tooLarge);
  await expect(documents.whenReady(doc.id)).rejects.toMatchObject({
    code: 'TOO_LARGE',
  });
  expect(documents.status(doc.id)).toBe('too-large');
  const other = await WorkspaceTesting.open({ workspaceId: 'local-doc-2' });
  const down = fakeHost();
  down.syncDocument.mockRejectedValue(new Error('helper down'));
  retain(documents, other);
  documents.register(bindLocalAgentTestDocument(other), down);
  await expect(documents.whenReady(other.id)).rejects.toMatchObject({
    code: 'UNAVAILABLE',
  });
  expect(documents.status(other.id)).toBe('recovering');
});

it('answers the agent’s editor requests once per host while any of its documents is open', async () => {
  const handlers: string[] = [];
  const work = { held: 0 };
  const documents = createLocalAgentDocuments({
    editorRequestHandler: (findDocument) => async (request) => {
      handlers.push(findDocument(request.documentId)?.id ?? 'none');
      return {
        op: 'geometry',
        boxes: [],
        textExtents: [],
        substitutedFontIds: [],
        diagnostics: [],
      };
    },
    retainEditorWork: () => {
      work.held += 1;
      return () => {
        work.held -= 1;
      };
    },
  });
  const host = fakeHost();
  const released = vi.fn();
  host.handleEditorRequests.mockReturnValue(released);
  const second = await WorkspaceTesting.open({ workspaceId: 'local-doc-2' });

  retain(documents, doc);
  retain(documents, second);
  const closeFirst = documents.register(bindLocalAgentTestDocument(doc), host);
  const closeSecond = documents.register(
    bindLocalAgentTestDocument(second),
    host,
  );
  expect(host.handleEditorRequests).toHaveBeenCalledTimes(1);
  expect(work.held).toBe(1);

  const [handler] = host.handleEditorRequests.mock.calls[0] as unknown as [
    (
      request: { documentId: string; libraryId: string },
      signal: AbortSignal,
    ) => Promise<unknown>,
  ];
  await handler(
    { documentId: second.id, libraryId: 'library' },
    new AbortController().signal,
  );
  expect(handlers).toEqual([second.id]);

  closeFirst();
  expect(released).not.toHaveBeenCalled();
  expect(work.held).toBe(1);
  closeSecond();
  expect(released).toHaveBeenCalledTimes(1);
  expect(work.held).toBe(0);
});

it('gives the shared handler back to a host whose documents are still open when another host lets it go', async () => {
  const geometry = {
    op: 'geometry' as const,
    boxes: [],
    textExtents: [],
    substitutedFontIds: [],
    diagnostics: [],
  };
  const answered: string[] = [];
  const documents = createLocalAgentDocuments({
    editorRequestHandler: (findDocument) => async (request) => {
      answered.push(findDocument(request.documentId)?.id ?? 'none');
      return geometry;
    },
  });
  // One handler for the helper's editor requests, as the shell keeps it: a second
  // registration replaces the first, and releasing removes only the current one.
  type Answer = Parameters<LocalAgentHost['handleEditorRequests']>[0];
  let current: Answer | null = null;
  const shell = fakeHost();
  shell.handleEditorRequests.mockImplementation((handler) => {
    current = handler;
    return () => {
      if (current === handler) current = null;
    };
  });
  // The account's leased host wraps the shell's and shares its one handler.
  const leased = {
    ...shell,
    handleEditorRequests: (handler: Answer) =>
      shell.handleEditorRequests((request, signal, observe) =>
        handler(request, signal, observe),
      ),
  } satisfies LocalAgentHost;
  const other = await WorkspaceTesting.open({ workspaceId: 'local-doc-2' });

  retain(documents, doc);
  documents.register(bindLocalAgentTestDocument(doc), leased);
  // A document offered on the shell's own host, held only for one question.
  const question = new AbortController();
  documents.retainEditor(other, question.signal);
  const closeOther = documents.register(
    bindLocalAgentTestDocument(other),
    shell,
  );
  question.abort();
  await closeOther();

  expect(current).not.toBeNull();
  await current!(
    {
      op: 'geometry',
      documentId: doc.id,
      libraryId: 'library',
    } as Parameters<Answer>[0],
    new AbortController().signal,
  );
  expect(answered).toEqual([doc.id]);
});

it('waits only for requests that need the current canvas during a local write', async () => {
  const graph = doc.getPages()[0]!.sceneGraph;
  doc.ydoc.transact(() => {
    graph.addNode({ ...createTestNode('frame'), id: 'bulk' });
    for (let index = 0; index < 80; index++)
      graph.addNode({ ...createTestNode('rect'), id: `bulk-${index}` }, 'bulk');
  });
  const host = fakeHost();
  const served: Array<{
    op: string;
    stillIntegrating: boolean;
    requestSnapshotOnly: boolean;
  }> = [];
  const documents = createLocalAgentDocuments({
    editorRequestHandler:
      () => async (request, _signal, _observer, options) => {
        served.push({
          op: request.op,
          stillIntegrating: graph.getNode('bulk') !== undefined,
          requestSnapshotOnly: options?.requestSnapshotOnly ?? false,
        });
        return {
          op: 'geometry',
          boxes: [],
          textExtents: [],
          substitutedFontIds: [],
          diagnostics: [],
        };
      },
  });
  retain(documents, doc);
  const close = documents.register(bindLocalAgentTestDocument(doc), host);
  const writer = await WorkspaceTesting.openFromUpdate(
    { workspaceId: 'replica' },
    Y.encodeStateAsUpdate(doc.ydoc),
  );
  try {
    await documents.whenReady(doc.id);
    const vector = Y.encodeStateVector(writer.ydoc);
    writer.getPages()[0]!.sceneGraph.removeNode('bulk');
    const [receive] = host.subscribeAgentUpdates.mock.calls[0]!;
    receive({
      kind: 'update',
      documentId: doc.id,
      libraryId: 'library',
      update: Y.encodeStateAsUpdate(writer.ydoc, vector),
      commit: {
        generation: 1,
        serverSequence: 1,
        stateHash: 'sha256:' + '0'.repeat(64),
        author: { kind: 'agent', runId: 'turn', onBehalfOf: 'user' },
      },
    });
    const [handle] = host.handleEditorRequests.mock.calls[0]!;
    const request = {
      op: 'geometry',
      documentId: doc.id,
      libraryId: 'library',
      crystal: '<Crystal />',
      rootIds: [],
    } as const;
    const signal = new AbortController().signal;
    const legacy = handle({ ...request, rootIds: [] }, signal);
    const revisioned = handle(
      { ...request, rootIds: [], revision: writer.getRevision() },
      signal,
    );
    const scope = { documentId: doc.id, libraryId: 'library' };
    const compile = handle(
      {
        ...scope,
        op: 'compile-programs',
        programs: [
          {
            id: 'plain',
            name: 'Plain',
            role: 'fill',
            source: 'half4 main(float2 p) { return half4(1); }',
            inputs: [],
          },
        ],
      },
      signal,
    );
    const capture = handle(
      { ...scope, op: 'capture-page', url: 'https://example.com' },
      signal,
    );
    const abort = new AbortController();
    const reason = new Error('Canvas read cancelled');
    const rejected = expect(
      handle({ ...request, rootIds: [] }, abort.signal),
    ).rejects.toBe(reason);
    abort.abort(reason);
    await flush();
    const servedBeforeIntegration = [...served];
    await rejected;
    await Promise.all([legacy, revisioned, compile, capture]);
    expect(servedBeforeIntegration).toEqual([
      { op: 'geometry', stillIntegrating: true, requestSnapshotOnly: true },
      {
        op: 'compile-programs',
        stillIntegrating: true,
        requestSnapshotOnly: false,
      },
      {
        op: 'capture-page',
        stillIntegrating: true,
        requestSnapshotOnly: false,
      },
    ]);
    expect(served.at(-1)).toEqual({
      op: 'geometry',
      stillIntegrating: false,
      requestSnapshotOnly: false,
    });
  } finally {
    await close();
    await writer.destroy();
  }
});

it('keeps snapshot reads independent of a failed pending write', async () => {
  const host = fakeHost();
  const geometry = {
    op: 'geometry' as const,
    boxes: [],
    textExtents: [],
    substitutedFontIds: [],
    diagnostics: [],
  };
  const render = {
    op: 'render',
    ok: false,
    reason: 'nothing-painted',
    detail: 'Empty canvas',
  } as const;
  let pendingAssets: Promise<void> | undefined;
  const documents = createLocalAgentDocuments({
    editorRequestHandler:
      () => async (request, _signal, _observer, options) => {
        expect(options?.requestSnapshotOnly).toBe(true);
        if (request.op !== 'render') return geometry;
        pendingAssets = options?.pendingAssets;
        return render;
      },
  });
  retain(documents, doc);
  const close = documents.register(bindLocalAgentTestDocument(doc), host);
  try {
    let rejectWrite!: (error: Error) => void;
    const write = new Promise<void>((_resolve, reject) => {
      rejectWrite = reject;
    });
    trackWorkspaceWrite(doc, write);
    const [handle] = host.handleEditorRequests.mock.calls[0]!;
    const request = {
      documentId: doc.id,
      libraryId: 'library',
      crystal: '<Crystal />',
      rootIds: [],
      revision: 'snapshot',
    };
    const signal = new AbortController().signal;
    const geometryRead = handle({ ...request, op: 'geometry' }, signal);
    const renderRead = handle(
      {
        ...request,
        op: 'render',
        maxEdgePx: 64,
        maxScale: 1,
        background: null,
      },
      signal,
    );
    const failure = new Error('Pending write failed');
    rejectWrite(failure);
    await expect(geometryRead).resolves.toEqual(geometry);
    await expect(renderRead).resolves.toEqual(render);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(pendingAssets).toBeDefined();
    await expect(pendingAssets).rejects.toBe(failure);
  } finally {
    await close();
  }
});

it('host teardown waits for an already retiring generation and rejects late resources', async () => {
  const documents = createLocalAgentDocuments();
  const host = fakeHost();
  retain(documents, doc);
  const release = documents.register(bindLocalAgentTestDocument(doc), host);
  await documents.whenReady(doc.id);
  let acknowledge!: () => void;
  host.closeDocument.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        acknowledge = resolve;
      }),
  );
  const retiring = release();
  await flush();
  let drained = false;
  const closingHost = documents.closeForHost(host).then(() => {
    drained = true;
  });
  await flush();
  expect(drained).toBe(false);
  acknowledge();
  await Promise.all([retiring, closingHost]);
  await documents.register(bindLocalAgentTestDocument(doc), host)();
  await expect(documents.whenReady(doc.id)).rejects.toMatchObject({
    code: 'NOT_OPEN',
  });
});

it('does not infer a library for an unproven document origin', async () => {
  const documents = createLocalAgentDocuments();
  const host = fakeHost();
  retain(documents, doc);
  const release = documents.register(doc, host);
  await expect(documents.whenReady(doc.id)).rejects.toMatchObject({
    code: 'NOT_OPEN',
  });
  expect(() => documents.capture(doc.id, 'owner')).toThrow(
    'LOCAL_AGENT_NOT_OPEN',
  );
  expect(host.openDocument).not.toHaveBeenCalled();
  expect(host.handleEditorRequests).not.toHaveBeenCalled();
  await release();
});

it.each([false, true])(
  'keeps a local editor ready without panel activity, view first=%s',
  async (viewFirst) => {
    const documents = createLocalAgentDocuments();
    const host = fakeHost();
    if (viewFirst) retain(documents, doc);
    const unregister = documents.register(
      bindLocalAgentTestDocument(doc),
      host,
      undefined,
      { readyWithEditor: true },
    );
    if (!viewFirst) {
      await flush();
      expect(host.syncDocument).not.toHaveBeenCalled();
      retain(documents, doc);
    }
    await flush();
    expect(host.openDocument).toHaveBeenCalledTimes(1);
    expect(documents.status(doc.id)).toBe('in-sync');
    await unregister();
    expect(host.closeDocument).toHaveBeenCalledTimes(1);
  },
);

it('retires unanswered preparation and fences the next editor behind the old close receipt', async () => {
  const documents = createLocalAgentDocuments();
  const host = fakeHost();
  let refuse!: (error: Error) => void;
  let acknowledge!: () => void;
  const unsubscribe = vi.fn();
  host.subscribeAgentUpdates.mockReturnValueOnce(unsubscribe);
  host.syncDocument.mockImplementationOnce(
    () =>
      new Promise<Uint8Array>((_, reject) => {
        refuse = reject;
      }),
  );
  host.closeDocument.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        acknowledge = resolve;
      }),
  );
  const register = (target: WorkspaceDoc) => {
    retain(documents, target);
    return documents.register(
      bindLocalAgentTestDocument(target),
      host,
      undefined,
      { readyWithEditor: true },
    );
  };
  const leave = register(doc);
  await flush();
  const listener = host.subscribeAgentUpdates.mock.calls[0]![0];
  const before = Y.encodeStateVector(doc.ydoc);
  const closed = vi.fn();
  const closing = leave().then(closed);
  await flush();
  expect(closed).toHaveBeenCalledOnce();
  expect(unsubscribe).toHaveBeenCalledOnce();
  const replacement = await WorkspaceTesting.open({ workspaceId: doc.id });
  const clean = Y.encodeStateVector(replacement.ydoc);
  const release = register(replacement);
  const stale = new Y.Doc();
  stale.getMap('obsolete').set('n', 1);
  const late = () =>
    listener({
      kind: 'update',
      libraryId: 'library',
      documentId: doc.id,
      update: Y.encodeStateAsUpdate(stale),
    });
  late();
  expect(Y.encodeStateVector(doc.ydoc)).toEqual(before);
  refuse(Object.assign(new Error('old reply'), { code: 'NOT_OPEN' }));
  await flush();
  expect(host.closeDocument).toHaveBeenCalledOnce();
  expect(host.openDocument).not.toHaveBeenCalled();
  expect(host.subscribeAgentUpdates).toHaveBeenCalledOnce();
  acknowledge();
  await flush();
  late();
  expect(host.subscribeAgentUpdates).toHaveBeenCalledTimes(2);
  expect(host.openDocument).toHaveBeenCalledOnce();
  expect(documents.status(doc.id)).toBe('in-sync');
  expect(Y.encodeStateVector(replacement.ydoc)).toEqual(clean);
  await Promise.all([closing, release()]);
  await flush();
  expect(host.closeDocument).toHaveBeenCalledTimes(2);
  stale.destroy();
  await replacement.destroy();
});

it.each(['request', 'panel', 'write'] as const)(
  'drains a prepared file after its first %s, even if the last view leaves during sync',
  async (use) => {
    const documents = createLocalAgentDocuments();
    const host = fakeHost();
    let resolve!: (state: Uint8Array) => void;
    host.syncDocument.mockImplementationOnce(
      () =>
        new Promise<Uint8Array>((r) => {
          resolve = r;
        }),
    );
    const release = documents.register(
      bindLocalAgentTestDocument(doc),
      host,
      undefined,
      { readyWithEditor: true },
    );
    const leave = retain(documents, doc);
    await flush();
    const [notify] = host.subscribeAgentUpdates.mock.calls[0]!;
    const agent = new Y.Doc();
    agent.getMap('agent').set('accepted', true);
    const deliver = () =>
      notify({
        kind: 'update',
        documentId: doc.id,
        libraryId: 'library',
        update: Y.encodeStateAsUpdate(agent),
      });
    const request =
      use === 'request'
        ? documents.whenReady(doc.id).catch((e: unknown) => e)
        : undefined;
    if (use === 'panel') documents.hold(doc.id)();
    if (use === 'write') deliver();
    leave();
    const closed = vi.fn();
    const closing = release().then(closed);
    await flush();
    expect(closed).not.toHaveBeenCalled();
    if (use !== 'write') deliver();
    resolve(Y.encodeStateVector(doc.ydoc));
    await closing;
    await request;
    expect(doc.ydoc.getMap('agent').get('accepted')).toBe(true);
    expect(host.closeDocument).toHaveBeenCalledOnce();
    agent.destroy();
  },
);

it('a second unused view cannot release the first view’s outstanding delivery', async () => {
  const documents = createLocalAgentDocuments();
  const host = fakeHost();
  const close = documents.register(
    bindLocalAgentTestDocument(doc),
    host,
    undefined,
    { readyWithEditor: true },
  );
  const first = retain(documents, doc);
  await documents.whenReady(doc.id);
  let deliver!: () => void;
  host.closeDocument.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        deliver = resolve;
      }),
  );
  first();
  await flush();
  const again = retain(documents, doc);
  again();
  const done = vi.fn();
  const closing = close().then(done);
  await flush();
  expect(done).not.toHaveBeenCalled();
  deliver();
  await closing;
  expect(host.closeDocument).toHaveBeenCalledOnce();
});

it('a slow opening copy cannot hold Home, a second file or account teardown', async () => {
  const documents = createLocalAgentDocuments();
  const host = fakeHost();
  let finish!: () => void;
  host.openDocument.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const open = (target: WorkspaceDoc) => {
    documents.register(bindLocalAgentTestDocument(target), host, undefined, {
      readyWithEditor: true,
    });
    return retain(documents, target);
  };
  const home = open(doc);
  await flush();
  expect(host.openDocument).toHaveBeenCalledOnce();
  home();
  const second = await WorkspaceTesting.open({ workspaceId: 'other' });
  open(second);
  await flush();
  expect(documents.status(second.id)).toBe('in-sync');
  const back = retain(documents, doc);
  await flush();
  back();
  const done = vi.fn();
  const quit = documents.closeForHost(host).then(done);
  await flush();
  expect(done).toHaveBeenCalledOnce();
  expect(host.closeDocument).toHaveBeenCalledTimes(1);
  finish();
  await quit;
  await flush();
  expect(host.closeDocument).toHaveBeenCalledTimes(2);
  expect(host.openDocument).toHaveBeenCalledTimes(2);
  expect(documents.status(doc.id)).toBe('unavailable');
  await second.destroy();
});

it('a restarted helper catches up an unused open file, then stops retrying after Home', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    const documents = createLocalAgentDocuments();
    const host = fakeHost();
    host.syncDocument.mockRejectedValueOnce(new Error('dead helper'));
    const leave = retain(documents, doc);
    const release = documents.register(
      bindLocalAgentTestDocument(doc),
      host,
      undefined,
      { readyWithEditor: true },
    );
    await flush();
    expect(documents.status(doc.id)).toBe('recovering');
    const [notify] = host.subscribeAgentUpdates.mock.calls[0]!;
    notify({ kind: 'resync', documentId: doc.id, libraryId: 'library' });
    await flush();
    expect(host.openDocument).toHaveBeenCalledOnce();
    expect(documents.status(doc.id)).toBe('in-sync');
    host.syncDocument.mockRejectedValueOnce(new Error('dead again'));
    notify({ kind: 'resync', documentId: doc.id, libraryId: 'library' });
    await flush();
    expect(documents.status(doc.id)).toBe('recovering');
    leave();
    await release();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(host.syncDocument).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
  }
});
