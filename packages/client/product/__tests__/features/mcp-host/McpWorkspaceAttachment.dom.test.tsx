import { bindLocalAgentTestDocument } from '../agent/local/_localAgentDocument';
import * as Y from 'yjs';
import { transferableAbortController } from 'node:util';
import { beforeEach } from 'vitest';
import type { WorkspaceRef } from '@repo/workspace';
import {
  WorkspaceDocProvider,
  WorkspaceDocumentBindingProvider,
} from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  ProductAccessProvider,
  type ProductRuntimeContext,
} from '@/features/product-access/ProductAccessProvider';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import { signedInProductAuth } from '../auth/_testProductRuntime';
import { fakeLocalAgentHost } from '../agent/local/_fakeLocalAgentHost';
import {
  hostedAgentLibraryId,
  localAgentDocuments,
} from '@/features/agent/local/localAgentDocuments';
import { bindWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
import { createAgentCanvasActivityStore } from '@/features/agent/application/agentCanvasActivity';
import { act, cleanup, render } from '@testing-library/react';
import { webcrypto } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceDoc } from '@repo/workspace';
import * as platform from '@/platform';
import { McpWorkspaceAttachment } from '@/features/mcp-host/ui/McpWorkspaceAttachment';

type HostOptions = Parameters<
  typeof import('@/features/mcp-host/application/startHostSession').startHostSession
>[0];

const mocks = vi.hoisted(() => ({
  connect: vi.fn<(options: HostOptions) => () => void>(() => () => {}),
  acquire: vi.fn(),
  pageId: 'first-page',
  readGraph: (): import('@repo/engine/scene').SceneGraphLike | null => null,
  selectedIds: ['first-node'],
  waitForReady: vi.fn(async (_id: string) => {}),
}));

vi.mock('@/features/agent/context/AgentSessionContext', () => ({
  useOptionalAgentSessionService: () => ({
    canvas: { acquire: mocks.acquire },
  }),
}));
vi.mock('@/features/mcp-host/application/startHostSession', () => ({
  startHostSession: mocks.connect,
}));
vi.mock('@/features/auth/authorizedFetch', () => ({
  createAuthorizedFetch: () => (input: RequestInfo | URL, init?: RequestInit) =>
    fetch(input, init),
}));
vi.mock(
  '@/features/editor/core/workspace/documentSync/DocumentSyncProvider',
  () => ({
    useDocumentSync: () => ({ waitForReady: mocks.waitForReady }),
  }),
);
vi.mock('@/features/editor/core/workspace/CanvasSessionContext', () => ({
  useOptionalCanvasSession: () => ({
    binding: {
      state: {
        scene: { getState: () => ({ graph: mocks.readGraph() }) },
        page: { getState: () => ({ activePageId: mocks.pageId }) },
        selection: {
          getState: () => ({
            selection: {
              targets: new Map(
                mocks.selectedIds.map((id) => [
                  id,
                  { kind: 'node', nodeId: id },
                ]),
              ),
            },
          }),
        },
      },
    },
  }),
}));

beforeEach(() => {
  vi.stubGlobal(
    'AbortSignal',
    Object.getPrototypeOf(transferableAbortController().signal).constructor,
  );
  vi.stubGlobal(
    'AbortController',
    class {
      constructor() {
        return transferableAbortController();
      }
    },
  );
});
const releases: Array<() => void> = [];
afterEach(() => {
  cleanup();
  for (const release of releases.splice(0).reverse()) release();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  mocks.waitForReady.mockImplementation(async () => {});
  mocks.acquire.mockReset();
  mocks.pageId = 'first-page';
  mocks.readGraph = () => null;
  mocks.selectedIds = ['first-node'];
});

const pro: ProductRuntimeContext = {
  kind: 'online',
  access: {
    schemaVersion: 1,
    userId: 'test-user',
    edition: 'pro',
    revision: '1',
  },
};
const free: ProductRuntimeContext = {
  kind: 'local-library',
  accountId: 'test-user',
  libraryId: 'library',
};
const hosted: WorkspaceRef['origin'] = {
  kind: 'hosted',
  accountId: 'test-user',
  sessionId: 'test-session',
  endpoint: 'https://api.crystal.test',
};
const local: WorkspaceRef['origin'] = {
  kind: 'local',
  accountId: 'test-user',
  libraryId: 'library',
};
async function attach(
  options: {
    context?: ProductRuntimeContext;
    origin?: WorkspaceRef['origin'] | null;
    helper?: boolean;
    authorizer?: boolean;
    authenticated?: boolean;
    codeProject?: platform.LocalAiHost['codeProject'];
  } = {},
) {
  const host = platform.getClientHost();
  const fake = fakeLocalAgentHost('mcp-context');
  const authorize = vi.fn();
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    ...host,
    ...(options.codeProject
      ? {
          localAi: {
            bindPrincipal: async () => {},
            deviceId: async () => 'device',
            publicKey: async () => 'key',
            signDeviceChallenge: async () => 'signature',
            discover: async () => ({ models: [], diagnostics: [] }),
            async *execute() {},
            acknowledge: async () => {},
            status: async () => null,
            dispose: async () => {},
            codeProject: options.codeProject,
          },
        }
      : {}),
    localAgent: options.helper ? fake.host : undefined,
    mcp: {
      relayOrigin: 'http://relay.test',
      authorizeLocalHost: options.authorizer ? authorize : undefined,
    },
  });
  const doc = await WorkspaceDoc.createEphemeral({
    workspaceId: 'mcp-context',
    clientId: 1,
  });
  releases.push(() => doc.destroy());
  for (const id of ['first-page', 'second-page', 'last-page'])
    doc.addPage(id, { id });
  mocks.readGraph = () => doc.getPage(mocks.pageId)?.sceneGraph ?? null;
  const requests: unknown[] = [];
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (typeof init?.body !== 'string')
        throw new Error('Expected an RPC JSON body');
      requests.push(JSON.parse(init.body));
      return Response.json({ content: [{ type: 'text', text: 'ok' }] });
    }),
  );
  const auth = signedInProductAuth();
  const snapshot = auth.session.getSnapshot();
  let currentSnapshot =
    options.authenticated === false
      ? { status: 'unauthenticated' as const }
      : snapshot;
  const listeners = new Set<() => void>();
  const session = {
    ...auth.session,
    getSnapshot: () => currentSnapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const tree = (
    origin = options.origin ?? hosted,
    context = options.context ?? pro,
    document = doc,
  ) => (
    <AuthServicesProvider session={session}>
      <ProductAccessProvider value={context}>
        <WorkspaceDocProvider value={document}>
          {options.origin === null ? (
            <McpWorkspaceAttachment document={document} />
          ) : (
            <WorkspaceDocumentBindingProvider
              value={{ ref: { workspaceId: document.id, origin } }}
            >
              <McpWorkspaceAttachment document={document} />
            </WorkspaceDocumentBindingProvider>
          )}
        </WorkspaceDocProvider>
      </ProductAccessProvider>
    </AuthServicesProvider>
  );
  const mount = render(tree());
  return {
    execution: mocks.connect.mock.calls[0]?.[0].execution,
    rerender: (
      origin: WorkspaceRef['origin'],
      context: ProductRuntimeContext,
      document = doc,
    ) => mount.rerender(tree(origin, context, document)),
    retireSession: () =>
      act(() => {
        currentSnapshot = { status: 'unauthenticated' };
        listeners.forEach((listener) => listener());
      }),
    requests,
    fake,
    authorize,
    doc,
    mount,
  };
}

it('exposes canvas tools through standalone MCP even when native project tools are installed', async () => {
  const codeProject = vi.fn(async () => ({ projects: [] }));
  const { execution } = await attach({ codeProject });
  const read = {
    name: 'read',
    description: 'Read the canvas',
    inputJsonSchema: {},
    readOnly: true,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (typeof init?.body !== 'string')
        throw new Error('Expected an RPC JSON body');
      if (JSON.parse(init.body).action === 'describe')
        return Response.json({
          content: [],
          structuredContent: { tools: [read] },
        });
      return Response.json({
        isError: true,
        content: [{ type: 'text', text: 'unknown-tool: no tool code_project' }],
      });
    }),
  );
  const context = {
    connectionId: 'connection',
    signal: new Request('http://api.test').signal,
  };
  const discovery = await execution!.execute('__describe', {}, context);
  const tools = discovery.structuredContent?.tools as { name: string }[];
  expect(tools).toContainEqual(read);
  expect(tools.map((tool) => tool.name)).not.toContain('code_project');
  const staleCall = await execution!.execute(
    'code_project',
    { action: 'list' },
    context,
  );
  expect(staleCall.isError).toBe(true);
  expect(codeProject).not.toHaveBeenCalled();
});

it('sends the current canvas context after document readiness without a React rerender', async () => {
  const { execution, requests } = await attach();
  mocks.waitForReady.mockImplementationOnce(async () => {
    mocks.pageId = 'second-page';
    mocks.selectedIds = ['second-node'];
  });
  await execution!.execute(
    'read',
    {},
    {
      connectionId: 'connection',
      signal: new Request('http://api.test').signal,
    },
  );
  expect(requests).toEqual([
    expect.objectContaining({
      editorContext: { pageId: 'second-page', selectedIds: ['second-node'] },
      activityStream: true,
    }),
  ]);
});

it('limits the current selection and releases the connection with the latest context', async () => {
  const { execution, requests } = await attach();
  mocks.pageId = 'last-page';
  mocks.selectedIds = Array.from({ length: 300 }, (_, i) => `node-${i}`);
  await execution!.releaseConnection?.('connection');
  expect(mocks.waitForReady).not.toHaveBeenCalled();
  expect(requests).toEqual([
    expect.objectContaining({
      action: 'release',
      editorContext: {
        pageId: 'last-page',
        selectedIds: mocks.selectedIds.slice(0, 256),
      },
    }),
  ]);
});

it('keeps streamed MCP work after RPC completion and finishes only that external owner', async () => {
  const store = createAgentCanvasActivityStore();
  releases.push(() => store.dispose());
  store.notePending('internal', 'turn', ['hero'], 'page');
  store.ready('internal');
  mocks.acquire.mockReturnValue({ store, release: () => undefined });
  const { execution } = await attach();
  const workResponse = (revision: number, active: boolean) =>
    new Response(
      JSON.stringify({
        kind: 'work',
        work: {
          generation: 'session',
          revision,
          pages: active ? [{ pageId: 'page', nodeIds: ['hero'] }] : [],
        },
      }) +
        '\n' +
        JSON.stringify({
          kind: 'result',
          result: { content: [{ type: 'text', text: 'ok' }] },
        }) +
        '\n',
      { headers: { 'content-type': 'application/x-ndjson' } },
    );
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => workResponse(1, true)),
  );
  await execution!.execute(
    'read',
    {},
    { connectionId: 'external', signal: new AbortController().signal },
  );
  expect(store.getSnapshot().runs).toHaveLength(2);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => workResponse(2, false)),
  );
  await execution!.execute(
    'complete_node_work',
    {},
    { connectionId: 'external', signal: new AbortController().signal },
  );
  expect(store.getSnapshot().runs.map((run) => run.turnId)).toEqual(['turn']);
});

it.each([free, pro])(
  'routes a local document through the helper for $kind without hosted execution',
  async (context) => {
    const { execution, fake, requests, doc, mount } = await attach({
      context,
      origin: local,
      helper: true,
      authorizer: true,
    });
    const editor = new AbortController();
    const unregister = localAgentDocuments.register(
      bindLocalAgentTestDocument(doc),
      fake.host,
    );
    localAgentDocuments.retainEditor(doc, editor.signal);
    fake.host.fetch.mockResolvedValue(
      Response.json({ content: [{ type: 'text', text: 'local' }] }),
    );
    let ready!: () => void;
    fake.host.openDocument.mockImplementationOnce(
      async () =>
        new Promise<void>((resolve) => {
          ready = resolve;
        }),
    );
    const pending = execution!.execute(
      'read',
      {},
      {
        connectionId: 'afab083b-a486-4691-b78a-91f145248f00',
        signal: new AbortController().signal,
      },
    );
    await vi.waitFor(() =>
      expect(fake.host.openDocument).toHaveBeenCalledOnce(),
    );
    expect(fake.host.fetch).not.toHaveBeenCalled();
    mocks.pageId = 'second-page';
    mocks.selectedIds = ['second-node'];
    ready();
    const result = await pending;
    expect(result).toMatchObject({
      content: [{ type: 'text', text: 'local' }],
    });
    expect(fake.host.bindPrincipal).toHaveBeenCalledWith('test-user');
    expect(fake.host.openDocument).toHaveBeenCalledOnce();
    const body = await fake.host.fetch.mock.calls[0]![0].clone().json();
    expect(body.editorContext).toMatchObject({
      pageId: 'second-page',
      selectedIds: ['second-node'],
    });
    expect(requests).toEqual([]);
    expect(mocks.connect.mock.calls[0]![0].authorization).toMatchObject({
      kind: 'local',
      scope: { userId: 'test-user', libraryId: 'library', documentId: doc.id },
    });
    mount.unmount();
    editor.abort();
    await unregister();
  },
);

it('routes a hosted native document through its canonical helper library and native authorization', async () => {
  const { execution, fake, requests, doc, mount, authorize } = await attach({
    origin: hosted,
    helper: true,
    authorizer: true,
  });
  bindWorkspaceDocumentRef(doc, { workspaceId: doc.id, origin: hosted });
  const editor = new AbortController();
  const unregister = localAgentDocuments.register(doc, fake.host, async () => {
    throw new Error('No hosted document request expected');
  });
  localAgentDocuments.retainEditor(doc, editor.signal);
  fake.host.fetch.mockResolvedValue(
    Response.json({ content: [{ type: 'text', text: 'native hosted' }] }),
  );
  const result = await execution!.execute(
    'look',
    {},
    {
      connectionId: 'afab083b-a486-4691-b78a-91f145248f00',
      signal: new AbortController().signal,
    },
  );
  expect(result).toMatchObject({
    content: [{ type: 'text', text: 'native hosted' }],
  });
  const libraryId = hostedAgentLibraryId(hosted.endpoint);
  expect(fake.host.openDocument).toHaveBeenCalledWith(
    doc.id,
    expect.any(Uint8Array),
    libraryId,
    { hosted: true },
  );
  expect(fake.host.bindPrincipal).toHaveBeenCalledWith(hosted.accountId);
  expect(
    fake.host.fetch.mock.calls[0]![0].headers.get('x-crystal-local-library'),
  ).toBe(libraryId);
  expect(mocks.connect.mock.calls[0]![0].authorization).toEqual({
    kind: 'local',
    authorize,
    scope: {
      userId: hosted.accountId,
      sessionId: 'test-session',
      libraryId,
      documentId: doc.id,
    },
  });
  expect(requests).toEqual([]);
  expect(mocks.waitForReady).not.toHaveBeenCalled();
  mount.unmount();
  editor.abort();
  await unregister();
});

it.each([
  { helper: false, authorizer: false },
  { helper: true, authorizer: false },
  { helper: false, authorizer: true },
])(
  'keeps hosted server execution without both native capabilities %#',
  async (capabilities) => {
    const { execution, requests, fake } = await attach({
      origin: hosted,
      ...capabilities,
    });
    const result = await execution!.execute(
      'read',
      {},
      {
        connectionId: 'connection',
        signal: new AbortController().signal,
      },
    );
    expect(result.isError).not.toBe(true);
    expect(requests).toHaveLength(1);
    expect(fake.host.fetch).not.toHaveBeenCalled();
    expect(mocks.connect.mock.calls[0]![0].authorization).toMatchObject({
      kind: 'hosted',
    });
  },
);

it.each([
  { context: free, origin: hosted },
  { context: pro, origin: null },
  { context: free, origin: local, helper: false, authorizer: true },
  { context: pro, origin: local, helper: true, authorizer: false },
  { context: pro, origin: hosted, authenticated: false },
])('does not register unavailable MCP mounts %#', async (options) => {
  await attach(options);
  expect(mocks.connect).not.toHaveBeenCalled();
});

it.each([local, hosted])(
  '$kind native MCP never falls back to server execution after an uncertain write',
  async (origin) => {
    const { execution, fake, requests, doc, mount } = await attach({
      context: pro,
      origin,
      helper: true,
      authorizer: true,
    });
    const editor = new AbortController();
    const libraryId =
      origin.kind === 'local'
        ? origin.libraryId
        : hostedAgentLibraryId(origin.endpoint);
    bindWorkspaceDocumentRef(doc, { workspaceId: doc.id, origin });
    const unregister = localAgentDocuments.register(
      doc,
      fake.host,
      origin.kind === 'hosted'
        ? async () => {
            throw new Error('No hosted document request expected');
          }
        : undefined,
    );
    localAgentDocuments.retainEditor(doc, editor.signal);
    const replica = await WorkspaceDoc.createEphemeral({
      workspaceId: doc.id,
      clientId: 2,
    });
    releases.push(() => replica.destroy());
    let emit:
      | Parameters<platform.LocalAgentHost['subscribeAgentUpdates']>[0]
      | undefined;
    let opened = false;
    const replicaHost: platform.LocalAgentHost = fake.host;
    vi.spyOn(replicaHost, 'subscribeAgentUpdates').mockImplementation(
      (listener) => {
        emit = listener;
        return () => {};
      },
    );
    vi.spyOn(replicaHost, 'openDocument').mockImplementation(
      async (_id, snapshot) => {
        if (snapshot.length > 0) Y.applyUpdate(replica.ydoc, snapshot);
        opened = true;
      },
    );
    vi.spyOn(replicaHost, 'syncDocument').mockImplementation(
      async (_id, stateVector) => {
        if (!opened)
          throw Object.assign(new Error('not open'), { code: 'NOT_OPEN' });
        emit?.({
          kind: 'update',
          libraryId,
          documentId: doc.id,
          update: Y.encodeStateAsUpdate(replica.ydoc, stateVector),
        });
        return Y.encodeStateVector(replica.ydoc);
      },
    );
    const localFetch = fake.host.fetch.mockImplementationOnce(async () => {
      replica.addPage('landed', { id: 'landed' });
      if (origin.kind === 'hosted') doc.addPage('landed', { id: 'landed' });
      else emit?.({ kind: 'resync', libraryId, documentId: doc.id });
      throw new TypeError('native transport lost after write');
    });
    const networkFetch = vi.mocked(globalThis.fetch);
    const result = await execution!.execute(
      'write',
      {},
      {
        connectionId: 'afab083b-a486-4691-b78a-91f145248f00',
        signal: new AbortController().signal,
      },
    );
    expect(localFetch).toHaveBeenCalledTimes(1);
    expect(networkFetch).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
    expect(result.content[0]).toMatchObject({
      type: 'text',
      text: expect.stringContaining('Inspect the document'),
    });
    fake.host.fetch.mockImplementationOnce(async () =>
      Response.json({
        content: [
          {
            type: 'text',
            text: replica.getPage('landed') ? 'landed' : 'missing',
          },
        ],
      }),
    );
    expect(
      await execution!.execute(
        'read',
        {},
        {
          connectionId: 'afab083b-a486-4691-b78a-91f145248f00',
          signal: new AbortController().signal,
        },
      ),
    ).toMatchObject({ content: [{ type: 'text', text: 'landed' }] });
    expect(requests).toEqual([]);
    expect(doc.getPage('landed')).toBeTruthy();
    mount.unmount();
    editor.abort();
    await unregister();
  },
);

it.each(
  [local, hosted].flatMap((origin) =>
    ['library', 'document', 'reopened-document', 'relay', 'session'].map(
      (change) => ({ origin, change }),
    ),
  ),
)(
  'retires $origin.kind native execution on $change lifetime changes and unmount',
  async ({ origin, change }) => {
    const { execution, fake, doc, mount, rerender, retireSession } =
      await attach({
        context: pro,
        origin,
        helper: true,
        authorizer: true,
      });
    const editor = new AbortController();
    bindWorkspaceDocumentRef(doc, { workspaceId: doc.id, origin });
    const unregister = localAgentDocuments.register(
      doc,
      fake.host,
      origin.kind === 'hosted'
        ? async () => {
            throw new Error('No hosted document request expected');
          }
        : undefined,
    );
    localAgentDocuments.retainEditor(doc, editor.signal);
    let nativeSignal: AbortSignal | undefined;
    fake.host.fetch.mockImplementation(async (request) => {
      const body = await request.clone().json();
      if (body.action === 'release') return Response.json({ content: [] });
      nativeSignal = request.signal;
      return new Promise<Response>((_resolve, reject) =>
        request.signal.addEventListener(
          'abort',
          () => reject(new Error('closed')),
          { once: true },
        ),
      );
    });
    const pending = execution!.execute(
      'read',
      {},
      {
        connectionId: 'afab083b-a486-4691-b78a-91f145248f00',
        signal: new AbortController().signal,
      },
    );
    await vi.waitFor(() => expect(nativeSignal).toBeDefined());
    if (change === 'library')
      rerender(
        origin.kind === 'local'
          ? { ...origin, libraryId: 'next-library' }
          : { ...origin, endpoint: 'https://next-api.crystal.test' },
        pro,
      );
    else if (change === 'document' || change === 'reopened-document') {
      const next = await WorkspaceDoc.createEphemeral({
        workspaceId: change === 'reopened-document' ? doc.id : 'next-document',
        clientId: 9,
      });
      releases.push(() => next.destroy());
      rerender(origin, pro, next);
    } else if (change === 'relay') {
      const host = platform.getClientHost();
      vi.mocked(platform.getClientHost).mockReturnValue({
        ...host,
        mcp: { ...host.mcp, relayOrigin: 'http://next-relay.test' },
      });
      rerender(origin, pro);
    } else retireSession();
    expect(nativeSignal?.aborted).toBe(true);
    expect((await pending).isError).toBe(true);
    await vi.waitFor(() =>
      expect(fake.host.bindPrincipal).toHaveBeenLastCalledWith(null),
    );
    const bodies = await Promise.all(
      fake.host.fetch.mock.calls.map(async ([request]) =>
        request.clone().json(),
      ),
    );
    expect(bodies.filter((body) => body.action === 'release')).toEqual([
      expect.objectContaining({
        documentId: doc.id,
        connectionId: 'afab083b-a486-4691-b78a-91f145248f00',
      }),
    ]);
    mount.unmount();
    editor.abort();
    await unregister();
  },
);

it('an editor without authenticated MCP admission mounts without requiring auth services', async () => {
  const doc = await WorkspaceDoc.createEphemeral({
    workspaceId: 'standalone-editor',
    clientId: 1,
  });
  releases.push(() => doc.destroy());
  render(
    <WorkspaceDocProvider value={doc}>
      <McpWorkspaceAttachment document={doc} />
    </WorkspaceDocProvider>,
  );
  expect(mocks.connect).not.toHaveBeenCalled();
  expect(mocks.acquire).not.toHaveBeenCalled();
});
