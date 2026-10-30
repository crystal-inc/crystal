import { createAgentCanvasActivityStore } from '@/features/agent/application/agentCanvasActivity';
import { cleanup, render } from '@testing-library/react';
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
vi.mock('@/features/auth/core/authServices', () => ({
  useOptionalAuthServices: () => null,
  useAuthServices: () => ({
    session: {
      getSnapshot: () => ({ status: 'authenticated' }),
      getRequestAuthorization: async () => ({
        credential: 'test-proof',
        credentials: 'include',
        headers: { 'x-crystal-csrf': 'test-proof' },
      }),
    },
  }),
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

async function attach() {
  const host = platform.getClientHost();
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    ...host,
    mcp: { relayOrigin: 'http://relay.test' },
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
  render(<McpWorkspaceAttachment document={doc} />);
  return { execution: mocks.connect.mock.calls[0]![0].execution, requests };
}

it('sends the current canvas context after document readiness without a React rerender', async () => {
  const { execution, requests } = await attach();
  mocks.waitForReady.mockImplementationOnce(async () => {
    mocks.pageId = 'second-page';
    mocks.selectedIds = ['second-node'];
  });
  await execution.execute(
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
  await execution.releaseConnection?.('connection');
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
  await execution.execute(
    'read',
    {},
    { connectionId: 'external', signal: new AbortController().signal },
  );
  expect(store.getSnapshot().runs).toHaveLength(2);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => workResponse(2, false)),
  );
  await execution.execute(
    'complete_node_work',
    {},
    { connectionId: 'external', signal: new AbortController().signal },
  );
  expect(store.getSnapshot().runs.map((run) => run.turnId)).toEqual(['turn']);
});
