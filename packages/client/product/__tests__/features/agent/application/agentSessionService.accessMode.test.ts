import { createORPCClient } from '@orpc/client';
import { RPCLink } from '@orpc/client/fetch';
import type { ContractRouterClient } from '@orpc/contract';
import {
  agentContract,
  AgentSendMessageInputSchema,
  type AgentCatalog,
  type AgentSessionModelOption,
  type AgentSessionSummary,
} from '@repo/api-contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createAgentAccessModeStorage } from '@/features/agent/application/agentAccessModeStorage';
import { createAgentSessionService } from '@/features/agent/application/agentSessionService';
import { startAgentChat } from '@/features/agent/application/startAgentChat';
import { createLocalAgentClient } from '@/features/agent/local/localAgentClient';
import { agentQueryKeys } from '@/features/agent/queries/queryKeys';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';

const readCatalog = vi.fn<(signal?: AbortSignal) => Promise<AgentCatalog>>();
vi.mock('@/platform/clientHostRegistry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform/clientHostRegistry')>()),
  getOptionalClientHost: () => ({ localAi: { agentCatalog: readCatalog } }),
}));

const model: AgentSessionModelOption = {
  id: 'device:acp:gemini:gemini-pro',
  displayName: 'Gemini',
  executionLocation: 'device',
  availability: 'available',
  vision: false,
};
const hostedModel: AgentSessionModelOption = {
  ...model,
  id: 'crystal:e2e:scripted',
  executionLocation: 'crystal',
};
const catalog: AgentCatalog = {
  registry: 'current',
  agents: [
    {
      id: 'acp:gemini',
      displayName: 'Gemini',
      tier: 'popular',
      signIn: 'signed-in',
      accessModes: ['ask', 'accept-edits', 'full-access'],
    },
  ],
};

beforeEach(() => {
  readCatalog.mockReset().mockResolvedValue(catalog);
  const values = new Map<string, string>();
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    },
  });
});

afterEach(() => vi.unstubAllGlobals());

const documentId = 'doc-1';
const message = {
  documentId,
  text: 'Draw a card',
  editorContext: { pageId: 'page-1', selectedIds: ['node-1'] },
};

function setup({
  onDevice = true,
  selectedModel = model,
  failFirstSend = false,
}: {
  onDevice?: boolean;
  selectedModel?: AgentSessionModelOption;
  failFirstSend?: boolean;
} = {}) {
  let created = 0;
  let sent = 0;
  const summary = (sessionId: string): AgentSessionSummary => ({
    sessionId,
    documentId,
    title: null,
    lastTurn: null,
    createdAt: new Date(0).toISOString(),
    model: {
      id: selectedModel.id,
      executionLocation: selectedModel.executionLocation,
    },
  });
  const fetch = vi.fn(async (request: Request) => {
    if (request.url.endsWith('/createSession'))
      return Response.json({ json: summary(`session-${++created}`) });
    if (request.url.endsWith('/rebindSession'))
      return Response.json({ json: { connected: true } });
    if (request.url.endsWith('/sendMessage') && ++sent === 1 && failFirstSend)
      throw new Error('First send failed');
    return Response.json({ json: { turnId: 'turn-1' } });
  });
  const api = onDevice
    ? createLocalAgentClient({ fetch })
    : createORPCClient<ContractRouterClient<{ agent: typeof agentContract }>>(
        new RPCLink({
          url: 'https://api.example.test/rpc',
          fetch,
          headers: ({ context }) => {
            expect(context).toEqual({});
            return {};
          },
        }),
      );
  const getAuthorization = async () => ({
    credential: '',
    credentials: 'omit' as const,
    headers: {},
  });
  const service = createAgentSessionService({
    api,
    draftAccountId: 'account-a',
    getAuthorization,
    captureRequest: () => ({
      api,
      getAuthorization,
      ...(onDevice ? { onDevice: true } : {}),
    }),
    connectDevice: async () => ({
      kind: 'connected',
      deviceId: 'device-1',
      connectionId: 'connection-1',
    }),
    uploadBaseUrl: '',
  });
  const storage = createAgentAccessModeStorage('account-a');
  const sends = () =>
    fetch.mock.calls.flatMap(([request]) =>
      request.url.endsWith('/sendMessage') ? [request] : [],
    );
  return { service, storage, sends };
}

it.each([
  { route: 'local helper', onDevice: true, selectedModel: model },
  { route: 'hosted Crystal', onDevice: false, selectedModel: hostedModel },
  { route: 'hosted device bridge', onDevice: false, selectedModel: model },
])(
  'sends the strict turn body and scopes the access mode header to the local link ($route)',
  async ({ onDevice, selectedModel }) => {
    const { service, storage, sends } = setup({ onDevice, selectedModel });
    service.queries.client.setQueryData(agentQueryKeys.catalog(), catalog);
    storage.save('draft:doc-1', 'ask');
    if (!onDevice) storage.save('session-1', 'ask');
    try {
      await service.createSession({
        documentId,
        model: selectedModel,
      });
      const input = {
        ...message,
        sessionId: 'session-1',
      };
      await expect(service.sendMessage(input)).resolves.toEqual({
        turnId: 'turn-1',
      });
      expect(storage.read('draft:doc-1')).toBe(onDevice ? null : 'ask');

      const request = sends()[0];
      expect(request?.headers.get('x-crystal-agent-access')).toBe(
        onDevice ? 'ask' : null,
      );
      const expected = {
        sessionId: input.sessionId,
        text: input.text,
        attachmentIds: [],
        editorContext: input.editorContext,
      };
      const body = await request?.json();
      expect(body).toEqual({ json: expected });
      expect(AgentSendMessageInputSchema.parse(body.json)).toEqual(expected);
    } finally {
      service.dispose();
    }
  },
);

it('sends the saved Ask header when the device catalog request rejects', async () => {
  const { service, storage, sends } = setup();
  readCatalog.mockRejectedValue(new Error('Catalog unavailable'));
  storage.save('session-1', 'ask');
  try {
    await service.createSession({ documentId, model });
    await expect(
      service.sendMessage({ ...message, sessionId: 'session-1' }),
    ).resolves.toEqual({ turnId: 'turn-1' });
    expect(readCatalog).toHaveBeenCalledOnce();
    expect(sends()[0]?.headers.get('x-crystal-agent-access')).toBe('ask');
  } finally {
    service.dispose();
  }
});

it('keeps sending Ask when a newly created chat fails its first send and the draft is retried', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: documentId });
  setCurrentDoc(doc);
  const { service, storage, sends } = setup({ failFirstSend: true });
  storage.save('draft:doc-1', 'ask');
  service.queries.client.setQueryData(agentQueryKeys.catalog(), catalog);
  try {
    const input = { ...message, model };
    await expect(startAgentChat(service, input)).rejects.toThrow(
      'First send failed',
    );
    await expect(startAgentChat(service, input)).resolves.toEqual({
      sessionId: 'session-2',
      turnId: 'turn-1',
    });
    expect(
      sends().map((request) => request.headers.get('x-crystal-agent-access')),
    ).toEqual(['ask', 'ask']);
    expect(storage.read('draft:doc-1')).toBeNull();
    expect(storage.read('session-2')).toBe('ask');
  } finally {
    service.dispose();
    setCurrentDoc(null);
    await doc.destroy();
  }
});
