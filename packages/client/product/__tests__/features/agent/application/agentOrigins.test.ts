import { WorkspaceTesting } from '@repo/workspace/testing';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import {
  bindWorkspaceEditAuthority,
  createWorkspaceEditAuthority,
} from '@/features/editor/core/workspace/workspaceEditAuthority';
import { startAgentChat } from '@/features/agent/application/startAgentChat';
import { expect, it, vi } from 'vitest';
import { createAgentSessionService } from '@/features/agent/application/agentSessionService';
import { createHostedCatalogScope } from '@/features/workspace-catalog/hostedCatalogTransport';
import { createHostedCatalogApi } from '@/features/workspace-catalog/hostedCatalogApi';
import { createResourceLinkContext } from '@/features/workspace-catalog/resourceLinkContext';
import { signedInProductAuth } from '../../auth/_testProductRuntime';

it('captures a fresh new turn while retaining the old pending turn HTTP origin for cancellation', async () => {
  const calls: { path: string; link: string | null; body: unknown }[] = [];
  let finishFirst!: (value: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    finishFirst = resolve;
  });
  let turn = 0;
  let finishImage!: (response: Response) => void;
  const pendingImage = new Promise<Response>((resolve) => {
    finishImage = resolve;
  });
  const fetch = vi.fn(async (request: Request) => {
    const path = new URL(request.url).pathname;
    calls.push({
      path,
      link: request.headers.get('x-crystal-resource-link'),
      body: await request.json(),
    });
    if (path.endsWith('/listSessions'))
      return Response.json({
        json: {
          sessions: [
            {
              sessionId: 'chat',
              documentId: 'file',
              model: { id: 'model', executionLocation: 'crystal' },
              title: null,
              lastTurn: null,
              createdAt: '2026-01-01T00:00:00Z',
            },
          ],
        },
      });
    if (path.endsWith('/sendMessage'))
      return ++turn === 1
        ? pending
        : Response.json({ json: { turnId: 'new-turn' } });
    if (path.endsWith('/readLookImage'))
      return request.headers.get('x-crystal-resource-link') === 'first'
        ? pendingImage
        : Response.json({ json: { mediaType: 'image/png', base64: 'new' } });
    if (path.endsWith('/cancelTurn'))
      return Response.json({ json: { result: 'requested' } });
    return new Response(null, { status: 404 });
  });
  const scope = createHostedCatalogScope({
    baseUrl: 'https://api.crystal.test',
    session: signedInProductAuth().session,
    fetch,
  });
  const data = new Map<string, string>();
  const links = createResourceLinkContext({
    scope,
    storage: {
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => {
        data.set(key, value);
      },
      removeItem: (key) => {
        data.delete(key);
      },
    },
  });
  links.remember('https://crystal.test/workspace/file?linkId=first');
  const service = createAgentSessionService({
    api: createHostedCatalogApi(scope),
    getAuthorization: scope.session.getRequestAuthorization,
    uploadBaseUrl: scope.endpoint,
    captureRequest: (documentId) => ({
      api: createHostedCatalogApi(
        scope,
        links.capture({ kind: 'workspace', id: documentId! }),
      ),
      getAuthorization: scope.session.getRequestAuthorization,
      signal: scope.signal,
    }),
    connectDevice: async () => ({
      kind: 'unavailable',
      diagnostic: { code: 'agent.device-required', message: 'test' },
    }),
  });
  const message = {
    documentId: 'file',
    sessionId: 'chat',
    text: 'one',
    editorContext: { pageId: 'page', selectedIds: [] },
  };
  const first = service.sendMessage(message);
  await vi.waitFor(() =>
    expect(calls.some((call) => call.path.endsWith('/sendMessage'))).toBe(true),
  );
  const unsubscribe = service.timelines.subscribe('chat', () => {});
  await vi.waitFor(() =>
    expect(calls.some((call) => call.path.endsWith('/eventsMany'))).toBe(true),
  );
  links.remember('https://crystal.test/workspace/file?linkId=replacement');
  await service.listSessions('file');
  const image = service.readLookImage({ sessionId: 'chat', assetRef: 'image' });
  const retiredImage = expect(image).rejects.toThrow();
  await vi.waitFor(() =>
    expect(
      calls.find((call) => call.path.endsWith('/readLookImage'))?.link,
    ).toBe('first'),
  );
  await service.sendMessage({ ...message, text: 'two' });
  finishImage(
    Response.json({ json: { mediaType: 'image/png', base64: 'old' } }),
  );
  await retiredImage;
  finishFirst(Response.json({ json: { turnId: 'old-turn' } }));
  await first;
  await service.cancelTurn('old-turn');
  await service.cancelTurn('new-turn');
  await service.listSessions('file');
  await service.readLookImage({ sessionId: 'chat', assetRef: 'old-image' });
  expect(
    calls
      .filter((call) => call.path.endsWith('/readLookImage'))
      .map((call) => call.link),
  ).toEqual(['first', 'replacement']);
  expect(
    calls
      .filter((call) => call.path.endsWith('/sendMessage'))
      .map((call) => call.link),
  ).toEqual(['first', 'replacement']);
  expect(
    calls
      .filter((call) => call.path.endsWith('/cancelTurn'))
      .map((call) => call.link),
  ).toEqual(['first', 'replacement']);
  await vi.waitFor(() =>
    expect(
      calls
        .filter((call) => call.path.endsWith('/eventsMany'))
        .map((call) => call.link),
    ).toEqual(['first', 'replacement']),
  );
  unsubscribe();
  service.dispose();
  scope.destroy();
});

it('keeps the launch link across a delayed create and same-session credential rotation while a fresh send captures its new link', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'file' });
  bindWorkspaceEditAuthority(
    doc,
    createWorkspaceEditAuthority({
      capabilities: { canView: true, canEdit: true },
      authorizationVersion: 'original-acquisition',
    }),
  );
  setCurrentDoc(doc);
  let credential = 'initial-proof';
  const base = signedInProductAuth().session;
  const session = {
    ...base,
    getRequestAuthorization: async () => ({
      credential,
      credentials: 'include' as const,
      headers: { 'x-crystal-csrf': credential },
    }),
  };
  let finish!: (response: Response) => void;
  const calls: Request[] = [];
  const scope = createHostedCatalogScope({
    baseUrl: 'https://api.crystal.test',
    session,
    fetch: async (request) => {
      calls.push(request);
      if (request.url.endsWith('/createSession'))
        return new Promise<Response>((resolve) => {
          finish = resolve;
        });
      if (request.url.endsWith('/sendMessage'))
        return Response.json({ json: { turnId: `turn-${calls.length}` } });
      return new Response(null, { status: 404 });
    },
  });
  const data = new Map<string, string>();
  const links = createResourceLinkContext({
    scope,
    storage: {
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => {
        data.set(key, value);
      },
      removeItem: (key) => {
        data.delete(key);
      },
    },
  });
  links.remember('https://crystal.test/workspace/file?linkId=first');
  const service = createAgentSessionService({
    api: createHostedCatalogApi(scope),
    getAuthorization: scope.session.getRequestAuthorization,
    uploadBaseUrl: scope.endpoint,
    captureRequest: (documentId) => ({
      api: createHostedCatalogApi(
        scope,
        links.capture({ kind: 'workspace', id: documentId! }),
      ),
      getAuthorization: scope.session.getRequestAuthorization,
      signal: scope.signal,
    }),
    connectDevice: async () => ({
      kind: 'unavailable',
      diagnostic: { code: 'agent.device-required', message: 'test' },
    }),
  });
  try {
    const pending = startAgentChat(service, {
      documentId: 'file',
      model: {
        id: 'model',
        displayName: 'Model',
        executionLocation: 'crystal',
        availability: 'available',
        vision: false,
      },
      text: 'Original launch',
      editorContext: { pageId: null, selectedIds: [] },
    });
    await vi.waitFor(() =>
      expect(
        calls.some((request) => request.url.endsWith('/createSession')),
      ).toBe(true),
    );
    credential = 'rotated-proof';
    links.remember('https://crystal.test/workspace/file?linkId=replacement');
    finish(
      Response.json({
        json: {
          sessionId: 'created',
          documentId: 'file',
          model: { id: 'model', executionLocation: 'crystal' },
          title: null,
          lastTurn: null,
          createdAt: '2026-01-01T00:00:00Z',
        },
      }),
    );
    await pending;
    const originalSend = calls.find((request) =>
      request.url.endsWith('/sendMessage'),
    )!;
    expect(originalSend.headers.get('x-crystal-resource-link')).toBe('first');
    expect(originalSend.headers.get('x-crystal-csrf')).toBe('rotated-proof');
    await service.sendMessage({
      documentId: 'file',
      sessionId: 'created',
      text: 'Explicit new send',
      editorContext: { pageId: null, selectedIds: [] },
    });
    expect(calls.at(-1)!.headers.get('x-crystal-resource-link')).toBe(
      'replacement',
    );
  } finally {
    service.dispose();
    scope.destroy();
    setCurrentDoc(null);
    await doc.destroy();
  }
});
