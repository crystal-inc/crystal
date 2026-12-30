import { bindLocalAgentTestDocument } from './_localAgentDocument';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  installClientHost,
  type LocalAgentHost,
  type LocalAgentUpdate,
} from '@/platform';
import { localAgentDocuments } from '@/features/agent/local/localAgentDocuments';
import { createMainCanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { noteAgentWork } from '@/shared/agent-work/agentWork';
import { fakeLocalAgentHost } from './_fakeLocalAgentHost';

vi.mock('@/shared/agent-work/agentWork', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/shared/agent-work/agentWork')>()),
  noteAgentWork: vi.fn(),
}));

const cleanups: (() => void | Promise<void>)[] = [];
beforeEach(() => {
  const unusedCapability = (): never => {
    throw new Error('Editor lifetime tests do not invoke host capabilities');
  };
  // Production installs a host before any editor registers its request handler.
  // Keep it installed until every document/view cleanup has finished.
  cleanups.push(
    installClientHost({
      navigation: {
        currentPath: () => '/',
        currentQuery: () => '',
        currentHash: () => '',
        replace: unusedCapability,
        push: unusedCapability,
        back: unusedCapability,
        forward: unusedCapability,
        subscribe: () => () => {},
      },
      files: { save: unusedCapability, pickFiles: unusedCapability },
      renderer: { kind: 'wasm', load: unusedCapability },
      detachedRenderer: { createSession: unusedCapability },
      configureViewport: unusedCapability,
      sessionCarrier: { kind: 'cookie' },
    }),
  );
});
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});
const flush = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};

it('a background resource and AI panel do not authorize headless work', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const { host } = fakeLocalAgentHost(doc.id);
  cleanups.push(
    localAgentDocuments.register(bindLocalAgentTestDocument(doc), host),
  );
  cleanups.push(localAgentDocuments.hold(doc.id));
  await expect(localAgentDocuments.whenReady(doc.id)).rejects.toMatchObject({
    code: 'NOT_OPEN',
  });
  expect(host.openDocument).not.toHaveBeenCalled();
});

it('two actual canvas sessions keep work available until the last owning signal aborts', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const { host } = fakeLocalAgentHost(doc.id);
  const first = new AbortController(),
    second = new AbortController();
  cleanups.push(
    () => first.abort(),
    () => second.abort(),
  );
  // Views may exist before their background resource registers.
  const canvas = createMainCanvasSession(doc, first.signal);
  createMainCanvasSession(doc, second.signal);
  cleanups.push(
    localAgentDocuments.register(bindLocalAgentTestDocument(doc), host),
  );
  const hidePanel = localAgentDocuments.hold(doc.id);
  await localAgentDocuments.whenReady(doc.id);
  hidePanel();
  canvas.content.release(); // Renderer unmount is not editor ownership.
  first.abort();
  await flush();
  expect(host.closeDocument).not.toHaveBeenCalled();
  await expect(localAgentDocuments.whenReady(doc.id)).resolves.toBeUndefined();
  second.abort();
  await flush();
  expect(host.closeDocument).toHaveBeenCalledTimes(1);
  await expect(localAgentDocuments.whenReady(doc.id)).rejects.toMatchObject({
    code: 'NOT_OPEN',
  });
  const reopened = new AbortController();
  cleanups.push(() => reopened.abort());
  createMainCanvasSession(doc, reopened.signal);
  await flush();
  expect(host.openDocument).toHaveBeenCalledTimes(1); // The previous pin was cleared.
  await localAgentDocuments.whenReady(doc.id);
  expect(host.openDocument).toHaveBeenCalledTimes(2);
});

it('a file held unseen answers the agent but is not on screen', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const { host } = fakeLocalAgentHost(doc.id);
  const held = new AbortController();
  cleanups.push(() => held.abort());
  cleanups.push(
    localAgentDocuments.register(bindLocalAgentTestDocument(doc), host),
  );
  localAgentDocuments.retainEditor(doc, held.signal, { unseen: true });
  await expect(localAgentDocuments.whenReady(doc.id)).resolves.toBeUndefined();
  expect(localAgentDocuments.isShown(doc.id, 'library')).toBe(false);
});

it('a file held unseen is copied without waiting for a canvas to paint it', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const { host } = fakeLocalAgentHost(doc.id);
  const view = new AbortController(),
    held = new AbortController();
  cleanups.push(
    () => view.abort(),
    () => held.abort(),
  );
  const neverPainted = vi.fn(() => () => {});
  cleanups.push(
    localAgentDocuments.register(
      bindLocalAgentTestDocument(doc),
      host,
      undefined,
      { readyWithEditor: true, prepareWhen: neverPainted },
    ),
  );
  createMainCanvasSession(doc, view.signal);
  await flush();
  expect(neverPainted).toHaveBeenCalledOnce();
  expect(host.openDocument).not.toHaveBeenCalled();
  localAgentDocuments.retainEditor(doc, held.signal, { unseen: true });
  await vi.waitFor(() => expect(host.openDocument).toHaveBeenCalledOnce());
});

it('says when the last view of a held file leaves and when one returns', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const { host } = fakeLocalAgentHost(doc.id);
  const held = new AbortController(),
    first = new AbortController(),
    second = new AbortController(),
    returned = new AbortController();
  cleanups.push(() => {
    for (const owner of [held, first, second, returned]) owner.abort();
  });
  cleanups.push(
    localAgentDocuments.register(bindLocalAgentTestDocument(doc), host),
  );
  createMainCanvasSession(doc, first.signal);
  createMainCanvasSession(doc, second.signal);
  localAgentDocuments.retainEditor(doc, held.signal, { unseen: true });
  await localAgentDocuments.whenReady(doc.id);
  const seen: boolean[] = [];
  cleanups.push(
    localAgentDocuments.subscribe(doc.id, () =>
      seen.push(localAgentDocuments.isShown(doc.id, 'library')),
    ),
  );
  expect(localAgentDocuments.isShown(doc.id, 'library')).toBe(true);
  expect(localAgentDocuments.isShown(doc.id, 'another library')).toBe(false);
  first.abort();
  expect(localAgentDocuments.isShown(doc.id, 'library')).toBe(true);
  second.abort();
  expect(seen.at(-1)).toBe(false);
  createMainCanvasSession(doc, returned.signal);
  expect(seen.at(-1)).toBe(true);
  await flush();
  expect(host.closeDocument).not.toHaveBeenCalled();
});

it('an agent reading or writing a file nobody shows keeps a hidden Crystal at full speed', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const { host } = fakeLocalAgentHost(doc.id);
  let deliver!: (message: LocalAgentUpdate) => void;
  vi.spyOn(host, 'subscribeAgentUpdates').mockImplementation(((
    listener: (message: LocalAgentUpdate) => void,
  ) => {
    deliver = listener;
    return () => undefined;
  }) as never);
  const held = new AbortController();
  cleanups.push(() => held.abort());
  cleanups.push(
    localAgentDocuments.register(bindLocalAgentTestDocument(doc), host),
  );
  localAgentDocuments.retainEditor(doc, held.signal, { unseen: true });
  await localAgentDocuments.whenReady(doc.id);
  vi.mocked(noteAgentWork).mockClear();

  const answer = host.handleEditorRequests.mock.calls.at(-1)![0];
  await answer(
    { op: 'hosted-access', documentId: doc.id, libraryId: 'library' } as never,
    new AbortController().signal,
  );
  expect(noteAgentWork).toHaveBeenCalledTimes(1);

  const replica = new Y.Doc();
  Y.applyUpdate(replica, Y.encodeStateAsUpdate(doc.ydoc));
  const before = Y.encodeStateVector(replica);
  replica.getMap('accepted').set('final', true);
  deliver({
    kind: 'update',
    libraryId: 'library',
    documentId: doc.id,
    update: Y.encodeStateAsUpdate(replica, before),
  });
  expect(noteAgentWork).toHaveBeenCalledTimes(2);
});

it('an already aborted view signal retains no editor', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const { host } = fakeLocalAgentHost(doc.id);
  const signal = AbortSignal.abort();
  createMainCanvasSession(doc, signal);
  cleanups.push(
    localAgentDocuments.register(bindLocalAgentTestDocument(doc), host),
  );
  await expect(localAgentDocuments.whenReady(doc.id)).rejects.toMatchObject({
    code: 'NOT_OPEN',
  });
});

it('an old host release cannot close or mutate a replacement document generation', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const old = fakeLocalAgentHost(doc.id),
    next = fakeLocalAgentHost(doc.id);
  const oldView = new AbortController(),
    nextView = new AbortController();
  cleanups.push(
    () => oldView.abort(),
    () => nextView.abort(),
  );
  localAgentDocuments.retainEditor(doc, oldView.signal);
  const oldRelease = localAgentDocuments.register(
    bindLocalAgentTestDocument(doc),
    old.host,
  );
  const oldHold = localAgentDocuments.hold(doc.id);
  await localAgentDocuments.whenReady(doc.id);
  let acknowledge!: () => void;
  vi.mocked(old.host.closeDocument).mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        acknowledge = resolve;
      }),
  );
  const closing = localAgentDocuments.closeForHost(old.host);
  await flush();
  const replacement = await WorkspaceTesting.open({ workspaceId: doc.id });
  expect(replacement).not.toBe(doc);
  localAgentDocuments.retainEditor(replacement, nextView.signal);
  cleanups.push(
    localAgentDocuments.register(
      bindLocalAgentTestDocument(replacement),
      next.host,
    ),
  );
  const nextHold = localAgentDocuments.hold(replacement.id);
  cleanups.push(nextHold);
  oldHold();
  oldView.abort();
  const staleRelease = oldRelease();
  acknowledge();
  await Promise.all([closing, staleRelease]);
  await localAgentDocuments.whenReady(replacement.id);
  expect(next.host.closeDocument).not.toHaveBeenCalled();
  expect(localAgentDocuments.status(replacement.id)).toBe('in-sync');
});

it('the resource persists final accepted agent bytes before flushing and closing its library', async () => {
  const { localLibraryFixture } =
    await import('../../workspace-runtime/_library');
  const { createWorkspaceDocumentService } =
    await import('@/features/workspace-runtime/workspaceDocumentService');
  const library = localLibraryFixture();
  const fake = fakeLocalAgentHost(library.ref.workspaceId);
  let deliver: ((message: LocalAgentUpdate) => void) | undefined;
  const host: LocalAgentHost = fake.host;
  vi.spyOn(host, 'subscribeAgentUpdates').mockImplementation((listener) => {
    deliver = listener;
    return () => {
      deliver = undefined;
    };
  });
  const documents = createWorkspaceDocumentService({
    localLibrary: library.host,
    localAgent: fake.host,
  });
  const opened = await documents.open(
    library.ref,
    new AbortController().signal,
  );
  const view = new AbortController();
  cleanups.push(() => view.abort());
  createMainCanvasSession(opened.doc, view.signal);
  await localAgentDocuments.whenReady(opened.doc.id);
  const replica = new Y.Doc();
  Y.applyUpdate(replica, Y.encodeStateAsUpdate(opened.doc.ydoc));
  const before = Y.encodeStateVector(replica);
  replica.getMap('accepted').set('final', true);
  const update = Y.encodeStateAsUpdate(replica, before);
  let acknowledge!: () => void;
  fake.host.closeDocument.mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => {
      acknowledge = resolve;
    });
    deliver?.({
      kind: 'update',
      libraryId: library.ref.origin.libraryId,
      documentId: opened.doc.id,
      update,
    });
  });
  const closing = opened.close();
  await flush();
  expect(library.close).not.toHaveBeenCalled();
  acknowledge();
  await closing;
  expect(library.close).toHaveBeenCalledOnce();
  const replay = new Y.Doc();
  const stored = await library.journal.load(opened.doc.id);
  for (const bytes of stored.updates) Y.applyUpdate(replay, bytes);
  expect(replay.getMap('accepted').get('final')).toBe(true);
});
