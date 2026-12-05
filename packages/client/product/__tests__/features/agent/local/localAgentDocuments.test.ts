import { bindLocalAgentTestDocument } from './_localAgentDocument';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { createNode } from '@repo/engine/nodes';
import type { ProgramDefinition } from '@repo/paint';
import { HostedAgentDocumentProjectionSchema } from '@repo/api-contracts';
import type { LocalAgentHost } from '@/platform';
import { createLocalAgentDocuments, hostedAgentLibraryId } from '@/features/agent/local/localAgentDocuments';
import { bindWorkspaceEditAuthority, createWorkspaceEditAuthority } from '@/features/editor/core/workspace/workspaceEditAuthority';
import { createWorkspaceHeadController } from '@/features/editor/core/workspace/workspaceHead';
import { workspaceHeadRegistry } from '@/features/editor/core/workspace/workspaceHeadRegistry';
import { bindWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
import { handleLocalAgentEditorRequest } from '@/features/agent/local/editor-requests/handleLocalAgentEditorRequest';
import { isReadyForDev } from '@/features/editor/core/code-mode/readyForDev';
import { awaitWorkspaceActionsIdle, runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { noFonts } from './editor-requests/_fixtures';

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
      if (!replica) throw Object.assign(new Error('LOCAL_AGENT_NOT_OPEN'), { code: 'NOT_OPEN' });
      return Y.encodeStateVector(replica);
    }),
    closeDocument: vi.fn(async () => {
      replica = null;
    }),
    subscribeAgentUpdates: vi.fn(() => () => undefined),
    handleEditorRequests: vi.fn<LocalAgentHost['handleEditorRequests']>(() => () => undefined),
  } satisfies LocalAgentHost;
  return host;
}

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

let doc: WorkspaceDoc;
const editors: AbortController[] = [];
const retain = (documents: ReturnType<typeof createLocalAgentDocuments>, target: WorkspaceDoc) => {
  const editor = new AbortController();
  editors.push(editor);
  return documents.retainEditor(target, editor.signal);
};
afterEach(() => { for (const editor of editors.splice(0)) editor.abort(); });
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

it('reads the open Hosted copy without a backend request, even when sync is offline', async () => {
  const documents = createLocalAgentDocuments({
    editorRequestHandler: () => async () => { throw new Error('Unexpected editor request'); },
  });
  const host = fakeHost();
  const backend = vi.fn(async () => { throw new Error('Unexpected backend request'); });
  const endpoint = 'https://crystal.test';
  bindWorkspaceDocumentRef(doc, {
    workspaceId: doc.id,
    origin: { kind: 'hosted', endpoint, accountId: 'user', sessionId: 'session' },
  });
  const revoke = bindWorkspaceEditAuthority(doc, createWorkspaceEditAuthority({
    authorizationVersion: 'v1',
    capabilities: { canView: true, canEdit: true },
  }));
  const head = createWorkspaceHeadController(doc.id);
  const confirmed = { generation: 1, serverSequence: 2, stateHash: `sha256:${'a'.repeat(64)}` };
  head.publishApplied(confirmed);
  const unpublish = workspaceHeadRegistry.publish(doc.id, head.store);
  retain(documents, doc);
  const unregister = documents.register(doc, host, backend);
  try {
    const [request] = host.handleEditorRequests.mock.calls[0]!;
    const scope = { op: 'hosted-snapshot' as const, documentId: doc.id, libraryId: hostedAgentLibraryId(endpoint) };
    const signal = new AbortController().signal;
    const current = await request(scope, signal);
    if (current.op !== 'hosted-snapshot') throw new Error('Expected a Hosted snapshot');
    expect(current.head).toEqual(confirmed);
    expect(current.document?.pages).toEqual(doc.getPages().map(({ id, name }) => ({ id, name })));
    head.setConnectivity('offline');
    await expect(request({ ...scope, knownRevision: current.revision }, signal)).resolves.toEqual({
      op: 'hosted-snapshot', head: null, revision: current.revision, document: null,
    });
    expect(backend).not.toHaveBeenCalled();
  } finally {
    await unregister();
    unpublish();
    revoke();
  }
});

async function hostedSnapshot() {
  const documents = createLocalAgentDocuments({
    editorRequestHandler: () => async () => { throw new Error('Unexpected editor request'); },
  });
  const host = fakeHost();
  const endpoint = 'https://crystal.test';
  bindWorkspaceDocumentRef(doc, {
    workspaceId: doc.id,
    origin: { kind: 'hosted', endpoint, accountId: 'user', sessionId: 'session' },
  });
  const revoke = bindWorkspaceEditAuthority(doc, createWorkspaceEditAuthority({
    authorizationVersion: 'v1',
    capabilities: { canView: true, canEdit: true },
  }));
  const head = createWorkspaceHeadController(doc.id);
  head.publishApplied({ generation: 1, serverSequence: 2, stateHash: `sha256:${'a'.repeat(64)}` });
  const unpublish = workspaceHeadRegistry.publish(doc.id, head.store);
  retain(documents, doc);
  const unregister = documents.register(doc, host, vi.fn());
  try {
    const [request] = host.handleEditorRequests.mock.calls[0]!;
    const result = await request(
      { op: 'hosted-snapshot', documentId: doc.id, libraryId: hostedAgentLibraryId(endpoint) },
      new AbortController().signal,
    );
    if (result.op !== 'hosted-snapshot' || !result.document) throw new Error('Expected a Hosted snapshot');
    return result.document;
  } finally {
    await unregister();
    unpublish();
    revoke();
  }
}

it('projects no programs key for a document without programs', async () => {
  const projection = await hostedSnapshot();
  expect('programs' in projection).toBe(false);
  expect(HostedAgentDocumentProjectionSchema.parse(projection)).toEqual(projection);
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
  expect(projection.programs).toEqual([['glow', expect.objectContaining({ id: 'glow', role: 'fill' })]]);
  expect(HostedAgentDocumentProjectionSchema.parse(projection)).toEqual(projection);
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

it('refuses with the helper’s reason when the document cannot be mirrored', async () => {
  const documents = createLocalAgentDocuments();
  await expect(documents.whenReady('not-open')).rejects.toMatchObject({ code: 'NOT_OPEN' });
  const tooLarge = fakeHost();
  tooLarge.openDocument.mockRejectedValue(Object.assign(new Error('big'), { code: 'TOO_LARGE' }));
  retain(documents, doc);
  documents.register(bindLocalAgentTestDocument(doc), tooLarge);
  await expect(documents.whenReady(doc.id)).rejects.toMatchObject({ code: 'TOO_LARGE' });
  expect(documents.status(doc.id)).toBe('too-large');
  const other = await WorkspaceTesting.open({ workspaceId: 'local-doc-2' });
  const down = fakeHost();
  down.syncDocument.mockRejectedValue(new Error('helper down'));
  retain(documents, other);
  documents.register(bindLocalAgentTestDocument(other), down);
  await expect(documents.whenReady(other.id)).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  expect(documents.status(other.id)).toBe('recovering');
});

it('answers the agent’s editor requests once per host while any of its documents is open', async () => {
  const handlers: string[] = [];
  const work = { held: 0 };
  const documents = createLocalAgentDocuments({
    editorRequestHandler: (findDocument) => async (request) => {
      handlers.push(findDocument(request.documentId)?.id ?? 'none');
      return { op: 'geometry', boxes: [], textExtents: [], substitutedFontIds: [], diagnostics: [] };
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
  const closeSecond = documents.register(bindLocalAgentTestDocument(second), host);
  expect(host.handleEditorRequests).toHaveBeenCalledTimes(1);
  expect(work.held).toBe(1);

  const [handler] = host.handleEditorRequests.mock.calls[0] as unknown as [
    (request: { documentId: string; libraryId: string }, signal: AbortSignal) => Promise<unknown>,
  ];
  await handler({ documentId: second.id, libraryId: 'library' }, new AbortController().signal);
  expect(handlers).toEqual([second.id]);

  closeFirst();
  expect(released).not.toHaveBeenCalled();
  expect(work.held).toBe(1);
  closeSecond();
  expect(released).toHaveBeenCalledTimes(1);
  expect(work.held).toBe(0);
});

it('requires the exact library and cancels a queued Ready for dev write when the last editor closes', async () => {
  const documents = createLocalAgentDocuments({
    editorRequestHandler: (findDocument) => (request, signal) =>
      handleLocalAgentEditorRequest(request, signal, {
        findDocument,
        provider: () => null,
        rasterizer: () => {
          throw new Error('Unexpected renderer use');
        },
        fonts: noFonts,
      }),
  });
  const host = fakeHost();
  const closeEditor = retain(documents, doc);
  const unregister = documents.register(bindLocalAgentTestDocument(doc), host);
  const [handler] = host.handleEditorRequests.mock.calls[0]!;
  const page = doc.getPages()[0]!;
  const frame = createNode('frame');
  page.sceneGraph.addNode(frame);
  const request = {
    op: 'ready-for-dev' as const,
    documentId: doc.id,
    libraryId: 'library',
    input: { pageId: page.id, nodeIds: [frame.id], readyForDev: true },
  };
  const signal = new AbortController().signal;
  await expect(
    handler({ ...request, libraryId: 'other-library' }, signal),
  ).rejects.toMatchObject({ code: 'NOT_OPEN' });

  let release!: () => void;
  const blocked = {
    promise: new Promise<void>((resolve) => {
      release = resolve;
    }),
    resolve: () => release(),
  };
  const action = runWorkspaceAction(
    doc,
    'Pending authoring action',
    () => blocked.promise,
  );
  try {
    const stale = handler(request, signal);
    closeEditor();
    retain(documents, doc);
    await expect(stale).rejects.toMatchObject({ name: 'AbortError' });
    blocked.resolve();
    await action;
    await awaitWorkspaceActionsIdle(doc);
    expect(isReadyForDev(doc, frame.id)).toBe(false);

    const [fresh] = host.handleEditorRequests.mock.calls[1]!;
    await expect(fresh(request, signal)).resolves.toMatchObject({
      op: 'ready-for-dev',
      frames: [{ nodeId: frame.id, changed: true }],
    });
    expect(isReadyForDev(doc, frame.id)).toBe(true);
  } finally {
    blocked.resolve();
    await unregister();
  }
});

it('host teardown waits for an already retiring generation and rejects late resources', async () => {
  const documents = createLocalAgentDocuments();
  const host = fakeHost();
  retain(documents, doc);
  const release = documents.register(bindLocalAgentTestDocument(doc), host);
  await documents.whenReady(doc.id);
  let acknowledge!: () => void;
  host.closeDocument.mockImplementationOnce(() => new Promise<void>((resolve) => { acknowledge = resolve; }));
  const retiring = release();
  await flush();
  let drained = false;
  const closingHost = documents.closeForHost(host).then(() => { drained = true; });
  await flush();
  expect(drained).toBe(false);
  acknowledge();
  await Promise.all([retiring, closingHost]);
  await documents.register(bindLocalAgentTestDocument(doc), host)();
  await expect(documents.whenReady(doc.id)).rejects.toMatchObject({ code: 'NOT_OPEN' });
});

it('does not infer a library for an unproven document origin', async () => {
  const documents = createLocalAgentDocuments();
  const host = fakeHost();
  retain(documents, doc);
  const release = documents.register(doc, host);
  await expect(documents.whenReady(doc.id)).rejects.toMatchObject({ code: 'NOT_OPEN' });
  expect(() => documents.capture(doc.id, 'owner')).toThrow('LOCAL_AGENT_NOT_OPEN');
  expect(host.openDocument).not.toHaveBeenCalled();
  expect(host.handleEditorRequests).not.toHaveBeenCalled();
  await release();
});
