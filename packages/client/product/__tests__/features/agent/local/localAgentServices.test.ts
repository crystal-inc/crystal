import { bindLocalAgentTestDocument } from './_localAgentDocument';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import * as platform from '@/platform';
import { createProductServices } from '@/createProductServices';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { bindWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
import { ProductCapabilityUnavailableError } from '@/features/product-access/useProductAccess';
import type { ProductServices } from '@/composition';
import { signedInProductAuth } from '../../auth/_testProductRuntime';
import { localAgentDocuments } from '@/features/agent/local/localAgentDocuments';
import { DEVICE_MODEL, fakeLocalAgentHost } from './_fakeLocalAgentHost';

/** Documents offered to the on-device agent, as the document service does on open. */
const offered: (() => void | Promise<void>)[] = [];
const offer = (doc: WorkspaceDoc, host: platform.LocalAgentHost) => {
  const view = new AbortController();
  localAgentDocuments.retainEditor(doc, view.signal);
  offered.push(
    () => view.abort(),
    localAgentDocuments.register(bindLocalAgentTestDocument(doc), host),
  );
};

const owned: ProductServices[] = [];
afterEach(async () => {
  for (const release of offered.splice(0)) await release();
  await Promise.allSettled(owned.splice(0).map((s) => s.dispose?.()));
  setCurrentDoc(null);
  vi.restoreAllMocks();
});

function withHost(
  localAgent: platform.LocalAgentHost | undefined,
  localAi?: Pick<platform.LocalAiHost, 'bindPrincipal'>,
) {
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    localAgent,
    localAi,
  } as unknown as platform.ClientHost);
}

async function openDoc(origin: 'local' | 'hosted'): Promise<WorkspaceDoc> {
  const doc = await WorkspaceTesting.open({
    workspaceId: `doc-${crypto.randomUUID()}`,
  });
  bindWorkspaceDocumentRef(doc, {
    workspaceId: doc.id,
    origin:
      origin === 'local'
        ? { kind: 'local', accountId: 'test-user', libraryId: 'library' }
        : {
            kind: 'hosted',
            endpoint: 'https://api.crystal.design',
            accountId: 'test-user',
            sessionId: 'test-session',
          },
  });
  setCurrentDoc(doc);
  return doc;
}

const freeContext = {
  kind: 'local-library' as const,
  accountId: 'test-user',
  libraryId: 'library',
};
const proContext = {
  kind: 'online' as const,
  access: {
    schemaVersion: 1 as const,
    userId: 'test-user',
    edition: 'pro' as const,
    revision: '1',
  },
};

it('Free runs the agent of a local document on the device: binds the account, never the network', async () => {
  const doc = await openDoc('local');
  const fake = fakeLocalAgentHost(doc.id);
  withHost(fake.host);
  offer(doc, fake.host);
  const network = vi.spyOn(globalThis, 'fetch');
  const services = createProductServices({ context: freeContext });
  owned.push(services);
  expect(services.agent).toBeDefined();
  const catalog = await services.agent!.listModels(doc.id);
  expect(catalog.models).toEqual([DEVICE_MODEL]);
  const launch = services.agent!.captureLaunch(doc.id);
  const session = await launch.createSession({
    documentId: doc.id,
    model: DEVICE_MODEL,
  });
  await launch.sendMessage({
    documentId: doc.id,
    sessionId: session.sessionId,
    text: 'Make a pricing card',
    editorContext: { pageId: doc.getPages()[0]!.id, selectedIds: [] },
  });
  expect(fake.order[0]).toBe('bind:test-user');
  expect(fake.order).toContain('rpc:sendMessage');
  // The document was mirrored only when the agent first needed it, before that request.
  expect(fake.order.indexOf('open')).toBeGreaterThan(
    fake.order.indexOf('rpc:listModels'),
  );
  expect(fake.order.indexOf('open')).toBeLessThan(
    fake.order.indexOf('rpc:createSession'),
  );
  expect(fake.host.bindPrincipal).toHaveBeenCalledTimes(1);
  expect(network).not.toHaveBeenCalled();
});

it('Free creates no agent without the on-device helper', async () => {
  withHost(undefined);
  const services = createProductServices({ context: freeContext });
  owned.push(services);
  expect(services.agent).toBeUndefined();
});

it('Pro routes a local document to the device agent and keeps hosted documents hosted', async () => {
  const local = await openDoc('local');
  const fake = fakeLocalAgentHost(local.id);
  withHost(fake.host);
  offer(local, fake.host);
  const services = createProductServices({
    context: proContext,
    session: signedInProductAuth().session,
  });
  owned.push(services);
  expect((await services.agent!.listModels(local.id)).models).toEqual([
    DEVICE_MODEL,
  ]);
  expect(fake.order).toEqual(['bind:test-user', 'rpc:listModels']);
  const hosted = await openDoc('hosted');
  const network = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(Response.json({ json: { sessions: [] } }));
  await services.agent!.listSessions(hosted.id);
  expect(fake.order).toEqual(['bind:test-user', 'rpc:listModels']);
  expect(network).toHaveBeenCalled();
});

it('Pro keeps refusing a local document when the device has no agent', async () => {
  const doc = await openDoc('local');
  withHost(undefined);
  const services = createProductServices({
    context: proContext,
    session: signedInProductAuth().session,
  });
  owned.push(services);
  await expect(services.agent!.listSessions(doc.id)).rejects.toBeInstanceOf(
    ProductCapabilityUnavailableError,
  );
});

it('Pro routes by the document origin, not by the current document', async () => {
  const local = await openDoc('local');
  setCurrentDoc(null);
  const fake = fakeLocalAgentHost(local.id);
  withHost(fake.host);
  offer(local, fake.host);
  offer(local, fake.host);
  const network = vi.spyOn(globalThis, 'fetch');
  const services = createProductServices({
    context: proContext,
    session: signedInProductAuth().session,
  });
  owned.push(services);
  expect((await services.agent!.listModels(local.id)).models).toEqual([
    DEVICE_MODEL,
  ]);
  await services.agent!.listSessions(local.id);
  await expect(
    services.agent!.listSessions('never-opened'),
  ).rejects.toMatchObject({ code: 'AGENT_DOCUMENT_ORIGIN_UNKNOWN' });
  expect(fake.order).toEqual([
    'bind:test-user',
    'rpc:listModels',
    'sync',
    'open',
    'rpc:listSessions',
  ]);
  expect(network).not.toHaveBeenCalled();
});

it('a replaced services instance disposing late never leaves the helper unbound', async () => {
  const doc = await openDoc('local');
  const fake = fakeLocalAgentHost(doc.id);
  const unbinds = () =>
    fake.order.filter((step) => step === 'bind:null' || step === 'ai:null');
  withHost(fake.host, {
    bindPrincipal: async (id) => {
      fake.order.push(`ai:${id}`);
    },
  });
  const old = createProductServices({ context: freeContext });
  offer(doc, fake.host);
  await old.agent!.listModels(doc.id);
  const next = createProductServices({ context: freeContext });
  owned.push(next);
  await next.agent!.listModels(doc.id);
  await old.dispose?.();
  expect(unbinds()).toEqual([]);
  await next.agent!.listModels(doc.id);
  expect(fake.order.filter((step) => step.startsWith('bind:'))).toEqual([
    'bind:test-user',
  ]);
  // Once every instance is gone the helper is unbound, and a new one binds again.
  await next.dispose?.();
  owned.length = 0;
  expect(unbinds()).toEqual(['bind:null', 'ai:null']);
  const later = createProductServices({ context: freeContext });
  owned.push(later);
  await later.agent!.listModels(doc.id);
  expect(fake.order.at(-2)).toBe('bind:test-user');
});

it('service disposal drains its accepted mirror delivery before principal release and library flush', async () => {
  const { localLibraryFixture } =
    await import('../../workspace-runtime/_library');
  const library = localLibraryFixture();
  const fake = fakeLocalAgentHost(library.ref.workspaceId);
  withHost(fake.host);
  const services = createProductServices({
    context: freeContext,
    localLibraryHost: library.host,
  });
  owned.push(services);
  const opened = await services.documents!.open(
    library.ref,
    new AbortController().signal,
  );
  const view = new AbortController();
  offered.push(
    () => view.abort(),
    () => opened.close(),
  );
  localAgentDocuments.retainEditor(opened.doc, view.signal);
  await services.agent!.listSessions(opened.doc.id);
  let acknowledge!: () => void;
  fake.host.closeDocument.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        acknowledge = resolve;
      }),
  );
  vi.mocked(library.journal.flush).mockClear();
  const disposal = services.dispose!();
  for (let i = 0; i < 30; i++) await Promise.resolve();
  expect(fake.order).not.toContain('bind:null');
  expect(library.journal.flush).not.toHaveBeenCalled();
  acknowledge();
  await disposal;
  expect(fake.order).toContain('bind:null');
  expect(library.journal.flush).toHaveBeenCalled();
  await expect(
    localAgentDocuments.whenReady(opened.doc.id),
  ).rejects.toMatchObject({ code: 'NOT_OPEN' });
  owned.length = 0;
});

it('a captured session and launch cannot follow a same-ID document into another library', async () => {
  const original = await openDoc('local');
  const fake = fakeLocalAgentHost(original.id);
  withHost(fake.host);
  offer(original, fake.host);
  const services = createProductServices({ context: freeContext });
  owned.push(services);
  const launch = services.agent!.captureLaunch(original.id);
  const session = await launch.createSession({
    documentId: original.id,
    model: DEVICE_MODEL,
  });
  expect(
    fake.host.fetch.mock.calls
      .at(-1)![0]
      .headers.get('x-crystal-local-library'),
  ).toBe('library');
  const restored = await WorkspaceTesting.open({ workspaceId: original.id });
  bindWorkspaceDocumentRef(restored, {
    workspaceId: restored.id,
    origin: { kind: 'local', accountId: 'test-user', libraryId: 'restored' },
  });
  setCurrentDoc(restored);
  offer(restored, fake.host);
  const calls = fake.host.fetch.mock.calls.length;
  await expect(async () =>
    launch.sendMessage({
      documentId: restored.id,
      sessionId: session.sessionId,
      text: 'old launch',
      editorContext: { pageId: restored.getPages()[0]!.id, selectedIds: [] },
    }),
  ).rejects.toThrow();
  await expect(async () =>
    services.agent!.readAttachment({
      sessionId: session.sessionId,
      attachmentId: 'original-file',
    }),
  ).rejects.toThrow();
  expect(fake.host.fetch).toHaveBeenCalledTimes(calls);
  await services.agent!.listSessions(restored.id);
  expect(
    fake.host.fetch.mock.calls
      .at(-1)![0]
      .headers.get('x-crystal-local-library'),
  ).toBe('restored');
});

it('reopening the original library refreshes retired session and undo captures without reusing them in the restored copy', async () => {
  const original = await openDoc('local');
  const fake = fakeLocalAgentHost(original.id);
  withHost(fake.host);
  offer(original, fake.host);
  const services = createProductServices({ context: freeContext });
  owned.push(services);
  const session = await services.agent!.createSession({
    documentId: original.id,
    model: DEVICE_MODEL,
  });
  const before = fake.host.fetch.getMockImplementation()!;
  fake.host.fetch.mockImplementation(async (request) => {
    const method = new URL(request.url).pathname.split('/').pop();
    if (method === 'listSessions')
      return Response.json({ json: { sessions: [session] } });
    if (method === 'listUndoableTurns')
      return Response.json({ json: { turnIds: ['old-turn'] } });
    if (method === 'undoTurn')
      return Response.json({
        json: { result: 'undone', reverted: 1, skipped: 0 },
      });
    return before(request);
  });
  await services.agent!.listUndoableTurns(session.sessionId);
  const restored = await WorkspaceTesting.open({ workspaceId: original.id });
  bindWorkspaceDocumentRef(restored, {
    workspaceId: restored.id,
    origin: { kind: 'local', accountId: 'test-user', libraryId: 'restored' },
  });
  offer(restored, fake.host);
  setCurrentDoc(restored);
  await expect(services.agent!.undoTurn('old-turn')).rejects.toThrow();
  offer(original, fake.host);
  setCurrentDoc(original);
  await services.agent!.listSessions(original.id, 'library');
  await services.agent!.listUndoableTurns(session.sessionId);
  await expect(services.agent!.undoTurn('old-turn')).resolves.toMatchObject({
    result: 'undone',
  });
  expect(
    fake.host.fetch.mock.calls
      .at(-1)![0]
      .headers.get('x-crystal-local-library'),
  ).toBe('library');
});

it('batch history waits for the exact local document replica before entering the helper', async () => {
  const doc = await openDoc('local');
  const fake = fakeLocalAgentHost(doc.id);
  withHost(fake.host);
  offer(doc, fake.host);
  const services = createProductServices({ context: freeContext });
  owned.push(services);
  let ready!: () => void;
  const waiting = new Promise<void>((resolve) => {
    ready = resolve;
  });
  const whenReady = vi
    .spyOn(localAgentDocuments, 'whenReady')
    .mockReturnValue(waiting);
  services.agent!.openReader!(doc.id, 'local-session', 'library');
  const release = services.agent!.timelines.subscribe(
    'local-session',
    () => {},
  );
  try {
    await vi.waitFor(() =>
      expect(whenReady).toHaveBeenCalledWith(doc.id, expect.any(AbortSignal)),
    );
    expect(fake.order).not.toContain('rpc:eventsMany');
    ready();
    await vi.waitFor(() => expect(fake.order).toContain('rpc:eventsMany'));
    const batch = fake.host.fetch.mock.calls.find(([request]) =>
      request.url.endsWith('/eventsMany'),
    )![0];
    expect(batch.headers.get('x-crystal-local-library')).toBe('library');
  } finally {
    release();
  }
});

it('sessions from the same local registration share one batch event source', async () => {
  const doc = await openDoc('local');
  const fake = fakeLocalAgentHost(doc.id);
  withHost(fake.host);
  offer(doc, fake.host);
  const services = createProductServices({ context: freeContext });
  owned.push(services);
  vi.spyOn(localAgentDocuments, 'whenReady').mockResolvedValue();
  services.agent!.openReader!(doc.id, 'local-session-1', 'library');
  services.agent!.openReader!(doc.id, 'local-session-2', 'library');
  const releases = ['local-session-1', 'local-session-2'].map((id) =>
    services.agent!.timelines.subscribe(id, () => {}),
  );
  try {
    await vi.waitFor(() => expect(fake.order).toContain('rpc:eventsMany'));
    const calls = fake.host.fetch.mock.calls.filter(([request]) =>
      request.url.endsWith('/eventsMany'),
    );
    expect(calls).toHaveLength(1);
    const request = await calls[0]![0].clone().json();
    expect(request.json.sessions).toEqual([
      { sessionId: 'local-session-1', sinceSeq: 0 },
      { sessionId: 'local-session-2', sinceSeq: 0 },
    ]);
  } finally {
    for (const release of releases) release();
  }
});
