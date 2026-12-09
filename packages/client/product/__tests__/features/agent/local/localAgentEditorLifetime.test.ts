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
import { fakeLocalAgentHost } from './_fakeLocalAgentHost';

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
