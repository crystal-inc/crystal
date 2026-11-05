import { expect, it, vi } from 'vitest';
import type {
  AgentSessionModelOption,
  AgentSessionSummary,
  AgentSessionStreamItem,
} from '@repo/api-contracts';
import type { AiDeviceConnection } from '@/features/ai-agent/aiExecutionService';
import {
  createAgentSessionService,
  type AgentRequestCapture,
} from '@/features/agent/application/agentSessionService';
import type { ApiClient } from '@/shared/api/client';
import { fakeAgentEventsMany } from '../_agentEventsMany';

const deviceModel: AgentSessionModelOption = {
  id: 'device:claude-code:sonnet',
  displayName: 'Claude Code',
  executionLocation: 'device',
  availability: 'available',
  vision: false,
};
const crystalModel: AgentSessionModelOption = {
  id: 'crystal:e2e:scripted',
  displayName: 'Crystal',
  executionLocation: 'crystal',
  availability: 'available',
  vision: false,
};
const localSummary: AgentSessionSummary = {
  sessionId: 'local-session',
  documentId: 'local-doc',
  model: { id: deviceModel.id, executionLocation: 'device' },
  title: null,
  lastTurn: null,
  createdAt: '2026-10-30T10:00:00.000Z',
};
const authorization = async () => ({
  credential: '',
  credentials: 'omit' as const,
  headers: {},
});

function agentApi(models: AgentSessionModelOption[]) {
  const events = vi.fn(
    async (
      _input: { sessionId: string; sinceSeq: number },
      { signal }: { signal: AbortSignal },
    ) =>
      (async function* (): AsyncIterable<AgentSessionStreamItem> {
        yield { kind: 'caught-up', seq: 0 };
        if (!signal.aborted)
          await new Promise<void>((resolve) =>
            signal.addEventListener('abort', () => resolve(), { once: true }),
          );
      })(),
  );
  return {
    listModels: vi.fn(async () => ({ models })),
    listSessions: vi.fn(async () => ({ sessions: [localSummary] })),
    rebindSession: vi.fn(async () => ({ connected: true })),
    createSession: vi.fn(async () => localSummary),
    sendMessage: vi.fn(async () => ({ turnId: 'turn-1' })),
    cancelTurn: vi.fn(async () => ({ result: 'requested' as const })),
    events,
    eventsMany: fakeAgentEventsMany(events),
  };
}

function setup() {
  const local = agentApi([deviceModel]);
  const hosted = agentApi([crystalModel]);
  const owner = new AbortController();
  let lifetime = new AbortController();
  const connectDevice = vi.fn(
    async (): Promise<AiDeviceConnection> => ({
      kind: 'connected',
      deviceId: 'mac',
      connectionId: 'c1',
    }),
  );
  let deviceListener:
    | ((device: Extract<AiDeviceConnection, { kind: 'connected' }>) => void)
    | undefined;
  const capture = (documentId?: string): AgentRequestCapture =>
    documentId === 'local-doc'
      ? {
          api: { agent: local } as unknown as Pick<ApiClient, 'agent'>,
          getAuthorization: authorization,
          signal: lifetime.signal,
          onDevice: true,
        }
      : {
          api: { agent: hosted } as unknown as Pick<ApiClient, 'agent'>,
          getAuthorization: authorization,
          signal: owner.signal,
        };
  const service = createAgentSessionService({
    captureRequest: capture,
    api: { agent: hosted } as unknown as Pick<ApiClient, 'agent'>,
    connectDevice,
    discoverDeviceModels: vi.fn(async () => []),
    getDeviceConnectionStatus: () => 'lost',
    reconnectDelaysMs: [1],
    subscribeDeviceConnected: (listener) => {
      deviceListener = listener;
      return () => undefined;
    },
    uploadBaseUrl: 'https://api.crystal.design',
    getAuthorization: authorization,
    rebindRetryDelayMs: 0,
  });
  return {
    service,
    local,
    hosted,
    connectDevice,
    replaceLocalCapture: () => {
      lifetime.abort();
      lifetime = new AbortController();
    },
    emitDevice: () =>
      deviceListener?.({
        kind: 'connected',
        deviceId: 'mac',
        connectionId: 'c2',
      }),
  };
}

it('lists the device agent models of a local document without a device connection', async () => {
  const h = setup();
  const catalog = await h.service.listModels('local-doc');
  expect(catalog).toEqual({ models: [deviceModel], diagnostics: [] });
  expect(h.local.listModels).toHaveBeenCalledWith(
    {},
    { signal: expect.any(AbortSignal) },
  );
  expect(h.connectDevice).not.toHaveBeenCalled();
  expect(h.hosted.listModels).not.toHaveBeenCalled();
  h.service.dispose();
});

it('creates and drives an on-device session without connecting or rebinding a device', async () => {
  const h = setup();
  await h.service.createSession({
    documentId: 'local-doc',
    model: deviceModel,
  });
  expect(h.local.createSession).toHaveBeenCalledWith({
    documentId: 'local-doc',
    model: expect.objectContaining({
      kind: 'device',
      offeringId: deviceModel.id,
    }),
  });
  await h.service.sendMessage({
    documentId: 'local-doc',
    sessionId: 'local-session',
    text: 'Make a card',
    editorContext: { pageId: 'p1', selectedIds: [] },
  });
  expect(h.local.sendMessage).toHaveBeenCalledTimes(1);
  expect(h.local.rebindSession).not.toHaveBeenCalled();
  expect(h.connectDevice).not.toHaveBeenCalled();
  h.emitDevice();
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(h.local.rebindSession).not.toHaveBeenCalled();
  h.service.dispose();
});

it('rejects unreadable local attachments before sending a device message', async () => {
  const h = setup();
  await h.service.createSession({
    documentId: 'local-doc',
    model: deviceModel,
  });
  await expect(
    h.service.sendMessage({
      documentId: 'local-doc',
      sessionId: 'local-session',
      text: 'Look',
      editorContext: { pageId: 'p1', selectedIds: [] },
      attachments: [
        { id: 'a', name: 'x.png', kind: 'file', url: 'https://x' } as never,
      ],
    }),
  ).rejects.toThrow('ATTACHMENT_UPLOAD_UNREADABLE');
  expect(h.local.sendMessage).not.toHaveBeenCalled();
  h.service.dispose();
});

it('keeps hosted drafts while the same user works on a local document', async () => {
  const h = setup();
  await h.service.listModels();
  const draft = h.service.drafts.get('hosted-doc', null, 'Unsent');
  await h.service.listModels('local-doc');
  await h.service.listModels();
  expect(h.service.drafts.get('hosted-doc', null)).toBe(draft);
  expect(draft.store.getState().text).toBe('Unsent');
  h.service.dispose();
});

it('local history Retry ignores a lost hosted relay and never resends the prompt', async () => {
  const h = setup();
  try {
    await h.service.createSession({
      documentId: 'local-doc',
      model: deviceModel,
    });
    await h.service.sendMessage({
      documentId: 'local-doc',
      sessionId: 'local-session',
      text: 'Original prompt',
      editorContext: {
        pageId: 'original-page',
        selectedIds: ['original-selection'],
      },
    });
    expect(h.service.getConnectionStatus('local-session')).toBe('idle');
    await h.service.retryConnection('local-session');
    await h.service.retryConnection(null, 'local-doc');
    expect(h.connectDevice).not.toHaveBeenCalled();
    expect(h.local.rebindSession).not.toHaveBeenCalled();
    expect(h.local.sendMessage).toHaveBeenCalledOnce();
  } finally {
    h.service.dispose();
  }
});

it('first hosted capture preserves the local conversation and its pending Stop', async () => {
  const h = setup();
  try {
    await h.service.createSession({
      documentId: 'local-doc',
      model: deviceModel,
    });
    await h.service.sendMessage({
      documentId: 'local-doc',
      sessionId: 'local-session',
      text: 'Original prompt',
      editorContext: { pageId: null, selectedIds: [] },
    });
    h.local.cancelTurn.mockRejectedValueOnce(new TypeError('transport failed'));
    await h.service.cancelTurn('turn-1');
    await h.service.listModels();
    expect(h.service.isStopping('turn-1')).toBe(true);
    await h.service.retryConnection('local-session');
    expect(h.local.cancelTurn).toHaveBeenCalledTimes(2);
    expect(h.hosted.cancelTurn).not.toHaveBeenCalled();
    expect(h.local.sendMessage).toHaveBeenCalledOnce();
  } finally {
    h.service.dispose();
  }
});

it('retiring a local document capture releases its failed Stop before replacement history opens', async () => {
  const h = setup();
  try {
    await h.service.createSession({
      documentId: 'local-doc',
      model: deviceModel,
    });
    await h.service.sendMessage({
      documentId: 'local-doc',
      sessionId: 'local-session',
      text: 'Original prompt',
      editorContext: { pageId: null, selectedIds: [] },
    });
    h.local.cancelTurn.mockRejectedValueOnce(new TypeError('transport failed'));
    await h.service.cancelTurn('turn-1');
    expect(h.service.isStopping('turn-1')).toBe(true);
    h.replaceLocalCapture();
    expect(h.service.isStopping('turn-1')).toBe(false);
    h.service.openReader!('local-doc', 'local-session', 'replacement-library');
    const release = h.service.timelines.subscribe('local-session', () => {});
    await vi.waitFor(() => expect(h.local.events).toHaveBeenCalled());
    expect(h.local.cancelTurn).toHaveBeenCalledOnce();
    expect(h.local.sendMessage).toHaveBeenCalledOnce();
    release();
  } finally {
    h.service.dispose();
  }
});

it('on-device event outages exhaust retries and explicit Retry reopens the same history', async () => {
  const h = setup();
  try {
    await h.service.listSessions('local-doc');
    h.local.events.mockRejectedValue(new TypeError('helper stream failed'));
    const release = h.service.timelines.subscribe('local-session', () => {});
    await vi.waitFor(() =>
      expect(h.service.timelines.getSnapshot('local-session').connection).toBe(
        'lost',
      ),
    );
    expect(h.local.events).toHaveBeenCalledTimes(2);
    await h.service.retryConnection('local-session');
    await vi.waitFor(() => expect(h.local.events).toHaveBeenCalledTimes(4));
    expect(
      h.local.events.mock.calls.every(([input]) => input.sinceSeq === 0),
    ).toBe(true);
    expect(h.local.sendMessage).not.toHaveBeenCalled();
    expect(h.local.rebindSession).not.toHaveBeenCalled();
    expect(h.connectDevice).not.toHaveBeenCalled();
    release();
  } finally {
    h.service.dispose();
  }
});
