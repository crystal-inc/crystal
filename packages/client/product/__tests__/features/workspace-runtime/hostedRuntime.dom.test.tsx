import * as Y from 'yjs';
import { afterEach, expect, it, vi } from 'vitest';
import {
  WorkspaceDoc,
  configureWorkspaceBackend,
  defaultWorkspaceBackend,
} from '@repo/workspace';
import { computeImageHash } from '@repo/shared';
import { createNode } from '@repo/engine/nodes';
import {
  DOC,
  ENDPOINT,
  FakeSocket,
  serverWithWorkspace,
} from '../../editor/core/workspace/_compactFakeServer';
import {
  __forgetDocumentFormats,
  rememberDocumentFormat,
} from '@/features/editor/core/workspace/documentFormat';
import { workspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';
import { createWorkspaceDocumentService } from '@/features/workspace-runtime/workspaceDocumentService';
import { signedInProductAuth } from '../auth/_testProductRuntime';
import { localLibraryFixture } from './_library';
import type { WorkspaceRealtimeProviderClientFactory } from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
const hostedRef = {
  workspaceId: 'same-id',
  origin: {
    kind: 'hosted' as const,
    endpoint: 'https://api.example.test/',
    accountId: 'test-user',
    sessionId: 'test-session',
  },
};
afterEach(() => __forgetDocumentFormats());

it('releases only the cancelled offscreen borrower while a compact opening is pending', async () => {
  const { server } = await serverWithWorkspace();
  server.hello = vi.fn();
  const ref = { ...hostedRef, workspaceId: DOC };
  rememberDocumentFormat(workspaceViewIdentity(DOC, ref).key, 'compact');
  const cacheKey = crypto.randomUUID();
  const releasedOrigin = vi.fn();
  const service = createWorkspaceDocumentService({
    session: signedInProductAuth().session,
    apiUrl: hostedRef.origin.endpoint,
    captureHosted: () => ({
      endpoint: ENDPOINT,
      cacheKey,
      releaseOrigin: releasedOrigin,
      webSocketProtocols: ['crystal-workspace-v3', 'proof'],
      fetchDocument: server.fetch,
      compactClientOptions: { webSocketFactory: () => new FakeSocket(server) },
    }),
  });
  const firstController = new AbortController();
  const secondController = new AbortController();
  const first = service.open(ref, firstController.signal);
  const firstResult = first.catch((error: unknown) => error);
  const second = service.open(ref, secondController.signal);
  const secondResult = second.catch((error: unknown) => error);
  try {
    await vi.waitFor(() => expect(server.hello).toHaveBeenCalledOnce());
    firstController.abort();
    let firstReleased = false;
    void firstResult.then(() => {
      firstReleased = true;
    });
    await vi.waitFor(() => expect(firstReleased).toBe(true));
    expect(await firstResult).toMatchObject({ name: 'AbortError' });
    expect(server.sockets.size).toBe(1);
    expect(releasedOrigin).not.toHaveBeenCalled();
    secondController.abort();
    expect(await secondResult).toMatchObject({ name: 'AbortError' });
    expect(server.sockets.size).toBe(0);
    expect(releasedOrigin).toHaveBeenCalledTimes(2);
  } finally {
    firstController.abort();
    secondController.abort();
  }
});

it('finishes an accepted asynchronous local action before retiring its last borrower', async () => {
  const lib = localLibraryFixture();
  const service = createWorkspaceDocumentService({ localLibrary: lib.host });
  const opened = await service.open(lib.ref, new AbortController().signal);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const page = opened.doc.getPages()[0]!;
  const action = opened.doc.atomic('Accepted', async () => {
    opened.doc.renamePage(page.id, 'Accepted before close');
    await gate;
  });
  await vi.waitFor(() =>
    expect(opened.doc.getPage(page.id)?.name).toBe('Accepted before close'),
  );
  const closing = opened.close();
  const result = action.then(
    () => 'committed',
    () => 'refused',
  );
  release();
  expect(await result).toBe('committed');
  await closing;
  const reopened = await service.open(lib.ref, new AbortController().signal);
  expect(reopened.doc.getPage(page.id)?.name).toBe('Accepted before close');
  await reopened.close();
  await service.flush();
});

it('keeps native libraries in Yjs when a Full document with the same id opens on current compact v4', async () => {
  const previous = defaultWorkspaceBackend();
  configureWorkspaceBackend('compact');
  const lib = localLibraryFixture();
  const reserved = await lib.storage.reserve(DOC, crypto.randomUUID());
  await lib.storage.markPopulated(reserved);
  await lib.storage.markPublished(reserved);
  const { server } = await serverWithWorkspace();
  rememberDocumentFormat(DOC, 'compact');
  const service = createWorkspaceDocumentService({
    localLibrary: lib.host,
    session: signedInProductAuth().session,
    apiUrl: hostedRef.origin.endpoint,
    captureHosted: () => ({
      endpoint: ENDPOINT,
      cacheKey: crypto.randomUUID(),
      webSocketProtocols: ['crystal-workspace-v3', 'proof'],
      fetchDocument: server.fetch,
      readAccess: async () => ({
        authorizationVersion: 'proof',
        capabilities: { canView: true, canEdit: true },
      }),
      compactClientOptions: { webSocketFactory: () => new FakeSocket(server) },
    }),
  });
  try {
    const local = await service.open(
      { ...lib.ref, workspaceId: DOC },
      new AbortController().signal,
    );
    const hosted = await service.open(
      { ...hostedRef, workspaceId: DOC },
      AbortSignal.timeout(3000),
    );
    expect(local.doc.backend).toBe('yjs');
    expect(hosted.doc.backend).toBe('compact');
    expect(local.doc).not.toBe(hosted.doc);
    expect(
      hosted.doc
        .getPages()
        .some((page) => page.sceneGraph.getNode('server-node')),
    ).toBe(true);
    expect(
      local.doc
        .getPages()
        .some((page) => page.sceneGraph.getNode('server-node')),
    ).toBe(false);
    await local.close();
    await hosted.close();
  } finally {
    configureWorkspaceBackend(previous);
    await service.flush();
  }
});

it('follows main server format correction in an offscreen service acquisition', async () => {
  const { server } = await serverWithWorkspace();
  const formats: string[] = [];
  const service = createWorkspaceDocumentService({
    session: signedInProductAuth().session,
    apiUrl: hostedRef.origin.endpoint,
    captureHosted: () => ({
      endpoint: ENDPOINT,
      cacheKey: 'format-correction-service',
      webSocketProtocols: ['crystal-workspace-v3', 'proof'],
      fetchDocument: server.fetch,
      readAccess: async () => ({
        authorizationVersion: 'proof',
        capabilities: { canView: true, canEdit: true },
      }),
      openDocument: (input) => {
        formats.push(input.backend ?? 'default');
        return WorkspaceDoc.open(input);
      },
      createClient: (options) => ({
        start: async () => {
          options.onCompactDocument?.();
        },
        dispose: async () => {},
        retryConnection: async () => {},
      }),
      compactClientOptions: { webSocketFactory: () => new FakeSocket(server) },
    }),
  });
  const opened = await service.open(
    { ...hostedRef, workspaceId: DOC },
    AbortSignal.timeout(3000),
  );
  expect(opened.doc.backend).toBe('compact');
  expect(formats).toEqual(['yjs', 'compact']);
  await opened.close();
  await service.flush();
});

it('shares one native image owner across borrowers and drains it before closing its handle', async () => {
  const lib = localLibraryFixture();
  const service = createWorkspaceDocumentService({ localLibrary: lib.host });
  const first = await service.open(lib.ref, new AbortController().signal);
  const second = await service.open(lib.ref, new AbortController().signal);
  expect(first.doc).toBe(second.doc);
  const bytes = new Uint8Array([1, 255, 0]),
    hash = computeImageHash(bytes);
  const node = createNode('image', { image: { src: hash, fit: 'cover' } });
  await first.doc.atomic('Image', () => {
    first.doc.addImage(hash, bytes);
    first.doc.getPages()[0]!.sceneGraph.addNode(node);
  });
  expect(first.doc.ydoc.getMap('images').has(hash)).toBe(false);
  await first.close();
  expect(lib.close).not.toHaveBeenCalled();
  expect(await second.doc.loadImage(hash)).toEqual(bytes);
  await second.close();
  const reopened = await service.open(lib.ref, new AbortController().signal);
  expect(await reopened.doc.loadImage(hash)).toEqual(bytes);
  expect(reopened.doc.getPages()[0]!.sceneGraph.getNode(node.id)).toBeDefined();
  await reopened.close();
  await service.flush();
});
it('same_id_different_origins_have_different_docs and hosted preserves the server authority owner', async () => {
  const lib = localLibraryFixture();
  const start = vi.fn(async () => {});
  const createClient: WorkspaceRealtimeProviderClientFactory = vi.fn(() => ({
    start,
    dispose: async () => {},
    retryConnection: async () => {},
  }));
  const readAccess = vi.fn(async () => ({
    authorizationVersion: 'server-proof',
    capabilities: { canView: true, canEdit: true },
  }));
  const service = createWorkspaceDocumentService({
    localLibrary: lib.host,
    session: signedInProductAuth().session,
    apiUrl: hostedRef.origin.endpoint,
    captureHosted: () => ({
      endpoint: 'wss://api.example.test/realtime/workspace',
      cacheKey: 'verified-hosted',
      webSocketProtocols: ['test-protocol'],
      readAccess,
      createClient,
      openDocument: (input) =>
        WorkspaceDoc.open({ ...input, onFreshDocument: undefined }),
    }),
  });
  const local = await service.open(lib.ref, new AbortController().signal);
  const hosted = await service.open(hostedRef, new AbortController().signal);
  expect(local.doc).not.toBe(hosted.doc);
  expect(local.doc.undo).not.toBe(hosted.doc.undo);
  expect(readAccess).toHaveBeenCalledOnce();
  expect(start).toHaveBeenCalledOnce();
  await local.close();
  expect(hosted.doc.getPages()).toHaveLength(1);
  await hosted.close();
});
it('a denied hosted link never opens its cached document or constructs realtime', async () => {
  const openDocument = vi.fn(async () => {
    throw new Error('Do not open');
  });
  const service = createWorkspaceDocumentService({
    session: signedInProductAuth().session,
    apiUrl: hostedRef.origin.endpoint,
    captureHosted: () => ({
      endpoint: 'wss://api.example.test/realtime/workspace',
      webSocketProtocols: ['test-protocol'],
      readAccess: async () => ({
        authorizationVersion: 'denied',
        capabilities: { canView: false, canEdit: false },
      }),
      openDocument,
    }),
  });
  await expect(
    service.open(
      { ...hostedRef, origin: { ...hostedRef.origin, linkId: 'denied' } },
      new AbortController().signal,
    ),
  ).rejects.toThrow('access');
  expect(openDocument).not.toHaveBeenCalled();
});
it('retired account, session and endpoint references fail before any credentialed transport is captured', async () => {
  const captureHosted = vi.fn(() => {
    throw new Error('No transport');
  });
  const service = createWorkspaceDocumentService({
    session: signedInProductAuth().session,
    apiUrl: hostedRef.origin.endpoint,
    captureHosted,
  });
  for (const origin of [
    { ...hostedRef.origin, accountId: 'other' },
    { ...hostedRef.origin, sessionId: 'old' },
    { ...hostedRef.origin, endpoint: 'https://another.example/' },
  ])
    await expect(
      service.open({ ...hostedRef, origin }, new AbortController().signal),
    ).rejects.toThrow();
  expect(captureHosted).not.toHaveBeenCalled();
});
it('an authenticated hosted open waits for the server instead of seeding a local page', async () => {
  const ref = { ...hostedRef, workspaceId: `server-${crypto.randomUUID()}` };
  const source = await WorkspaceDoc.createEphemeral({
    workspaceId: ref.workspaceId,
  });
  const observed: boolean[] = [];
  const service = createWorkspaceDocumentService({
    session: signedInProductAuth().session,
    apiUrl: ref.origin.endpoint,
    captureHosted: () => ({
      endpoint: 'wss://api.example.test/realtime/workspace',
      cacheKey: ref.workspaceId,
      webSocketProtocols: ['test-protocol'],
      readAccess: async () => ({
        authorizationVersion: 'server-proof',
        capabilities: { canView: true, canEdit: true },
      }),
      createClient: (options) => ({
        async start() {
          observed.push(options.document.isAwaitingAuthority());
          Y.applyUpdate(
            options.document.ydoc,
            Y.encodeStateAsUpdate(source.ydoc),
          );
          options.head.publishApplied({
            generation: 1,
            serverSequence: 1,
            stateHash: `sha256:${'a'.repeat(64)}`,
          });
          await options.document.whenHydrated();
        },
        dispose: async () => {},
        retryConnection: async () => {},
      }),
    }),
  });
  const opened = await service.open(ref, new AbortController().signal);
  expect(observed).toEqual([true]);
  expect(opened.doc.getPages()).toHaveLength(1);
  await opened.close();
  await source.destroy();
});
