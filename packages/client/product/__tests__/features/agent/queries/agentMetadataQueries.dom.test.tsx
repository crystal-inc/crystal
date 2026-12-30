import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { useAgentModels } from '@/features/agent/queries/useAgentModels';
import { useAgentSessions } from '@/features/agent/queries/useAgentSessions';
import type { AgentModelCatalog } from '@/features/agent/application/agentSessionService';
import {
  focusManager,
  onlineManager,
  QueryClient,
  QueryObserver,
  QueryClientProvider,
} from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import type { AgentSessionSummary } from '@repo/api-contracts';
import { createAgentMetadataQueries } from '@/features/agent/queries/agentMetadataQueries';
let queriesForHook: ReturnType<typeof createAgentMetadataQueries> | null = null;
vi.mock('@/features/agent/context/AgentSessionContext', () => ({
  useOptionalAgentSessionService: () =>
    queriesForHook ? { queries: queriesForHook } : null,
}));
const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanup();
  queriesForHook = null;
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.useRealTimers();
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
});
const summary: AgentSessionSummary = {
  sessionId: 'chat',
  documentId: 'doc',
  model: { id: 'model', executionLocation: 'crystal' },
  title: null,
  lastTurn: null,
  createdAt: '2026-11-05T00:00:00Z',
};
function setup(client = new QueryClient()) {
  const source = {
    models: vi.fn(
      async (
        _signal: AbortSignal,
        _documentId?: string,
        _libraryId?: string,
      ): Promise<AgentModelCatalog> => ({
        models: [],
        diagnostics: [],
      }),
    ),
    sessions: vi.fn(
      async (
        _doc: string,
        _signal: AbortSignal,
        _libraryId?: string,
      ): Promise<readonly AgentSessionSummary[]> => [summary],
    ),
  };
  const queries = createAgentMetadataQueries(client, source);
  cleanups.push(() => {
    queries.dispose();
    client.clear();
  });
  return { client, source, queries };
}
it('shares reads with observers and refreshes the active catalogues without dropping session data', async () => {
  const { client, source, queries } = setup();
  const catalogue = (message: string): AgentModelCatalog => ({
    models: [],
    diagnostics: [{ code: 'agent.device-disconnected', message }],
  });
  const hostedInitial = catalogue('Hosted catalogue');
  const localInitial = catalogue('Local catalogue');
  source.models.mockImplementation(async (_signal, _doc, libraryId) =>
    libraryId === 'library' ? localInitial : hostedInitial,
  );
  const hosted = new QueryObserver(client, queries.modelsOptions());
  const local = new QueryObserver(
    client,
    queries.modelsOptions('doc', 'library'),
  );
  const stopHosted = hosted.subscribe(() => {});
  const stopLocal = local.subscribe(() => {});
  try {
    expect(await Promise.all([queries.models(), queries.models()])).toEqual([
      hostedInitial,
      hostedInitial,
    ]);
    expect(await queries.models('doc', 'library')).toEqual(localInitial);
    expect(source.models).toHaveBeenCalledTimes(2);
    expect(source.models).toHaveBeenCalledWith(
      expect.any(AbortSignal),
      undefined,
      undefined,
    );
    expect(source.models).toHaveBeenCalledWith(
      expect.any(AbortSignal),
      'doc',
      'library',
    );
    expect(hosted.getCurrentResult().data).toEqual(hostedInitial);
    expect(local.getCurrentResult().data).toEqual(localInitial);

    const sessionKey = queries.sessionsOptions('doc').queryKey;
    expect(await queries.sessions('doc')).toEqual([summary]);
    expect(await queries.sessions('doc')).toEqual([summary]);
    expect(source.sessions).toHaveBeenCalledOnce();
    await queries.invalidateSessions('doc');
    expect(queries.sessionsRevision('doc')).not.toBe('0:0');
    expect(client.getQueryData(sessionKey)).toEqual([summary]);
    source.sessions.mockResolvedValue([]);
    expect(await queries.sessions('doc')).toEqual([]);
    expect(source.sessions).toHaveBeenCalledTimes(2);

    const hostedUpdated = catalogue('Updated hosted catalogue');
    const localUpdated = catalogue('Updated local catalogue');
    source.models.mockClear();
    source.models.mockImplementation(async (_signal, _doc, libraryId) =>
      libraryId === 'library' ? localUpdated : hostedUpdated,
    );
    await queries.invalidateModels();
    expect(source.models).toHaveBeenCalledTimes(2);
    expect(source.models).toHaveBeenCalledWith(
      expect.any(AbortSignal),
      undefined,
      undefined,
    );
    expect(source.models).toHaveBeenCalledWith(
      expect.any(AbortSignal),
      'doc',
      'library',
    );
    expect(hosted.getCurrentResult().data).toEqual(hostedUpdated);
    expect(local.getCurrentResult().data).toEqual(localUpdated);
  } finally {
    stopHosted();
    stopLocal();
  }
});
it('uses one polling observer for canvas and chat consumers and keeps active statuses fresh', async () => {
  vi.useFakeTimers();
  const { source, queries } = setup();
  source.sessions.mockResolvedValue([
    { ...summary, lastTurn: { turnId: 'turn', status: 'running' } },
  ]);
  const canvas = vi.fn(),
    chat = vi.fn();
  const stopCanvas = queries.observeSessions('doc', canvas);
  const stopChat = queries.observeSessions('doc', chat);
  await vi.advanceTimersByTimeAsync(0);
  expect(source.sessions).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(3000);
  expect(source.sessions).toHaveBeenCalledTimes(2);
  stopCanvas();
  await vi.advanceTimersByTimeAsync(3000);
  expect(source.sessions).toHaveBeenCalledTimes(3);
  stopChat();
  await vi.advanceTimersByTimeAsync(30000);
  expect(source.sessions).toHaveBeenCalledTimes(3);
});
it('isolates service lifetimes and prevents retired async reads from filling the cache', async () => {
  const { client, source, queries } = setup();
  let finish!: (value: readonly AgentSessionSummary[]) => void;
  source.sessions.mockImplementationOnce(
    async () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const loading = queries.sessions('doc');
  const rejected = expect(loading).rejects.toBeDefined();
  queries.dispose();
  finish([summary]);
  await rejected;
  const next = setup(client);
  expect(next.queries.sessionsRevision('doc')).toBe('0:0');
  await next.queries.sessions('doc');
  expect(next.source.sessions).toHaveBeenCalledOnce();
});

it('rekeys mounted model readers and reports an explicit reset only when the owner retires', async () => {
  const { client, source, queries } = setup();
  source.models.mockResolvedValueOnce({
    models: [],
    diagnostics: [
      { code: 'agent.device-disconnected', message: 'First origin' },
    ],
  });
  source.models.mockResolvedValueOnce({
    models: [],
    diagnostics: [
      { code: 'agent.device-disconnected', message: 'Second origin' },
    ],
  });
  queriesForHook = queries;
  function Models() {
    const result = useAgentModels();
    return createElement(
      'span',
      null,
      result.data?.diagnostics[0]?.message ?? 'Loading',
    );
  }
  render(createElement(QueryClientProvider, { client }, createElement(Models)));
  await screen.findByText('First origin');

  let finish: ((value: readonly AgentSessionSummary[]) => void) | undefined;
  source.sessions.mockImplementationOnce(
    async () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const notifications: (readonly AgentSessionSummary[] | undefined)[] = [];
  const release = queries.observeSessions(
    'doc',
    (sessions) => {
      notifications.push(sessions);
    },
    () => true,
  );
  try {
    await waitFor(() => expect(finish).toBeTypeOf('function'));
    expect(notifications).toEqual([]);
    await act(() => queries.invalidateSessions('doc'));
    expect(notifications).not.toContain(undefined);

    act(() => queries.clear());
    expect(notifications).toContain(undefined);
    await screen.findByText('Second origin');
    expect(screen.queryByText('First origin')).toBeNull();
    expect(source.models).toHaveBeenCalledTimes(2);
  } finally {
    finish?.([summary]);
    release();
  }
});

it('keeps a mounted chat list on the owner the service reads for', async () => {
  const { client, source, queries } = setup();
  queriesForHook = queries;
  const answer = (title: string) =>
    source.sessions.mockResolvedValue([{ ...summary, title }]);
  function Chats() {
    const { data } = useAgentSessions('doc');
    return createElement('span', null, data?.[0]?.title ?? 'Loading');
  }
  answer('First owner');
  render(createElement(QueryClientProvider, { client }, createElement(Chats)));
  await screen.findByText('First owner');

  answer('Second owner');
  act(() => queries.clear());
  await screen.findByText('Second owner');
  answer('Renamed');
  await act(() => queries.invalidateSessions('doc'));
  await screen.findByText('Renamed');
});

it('shares one poller per local library while isolating identical document IDs', async () => {
  vi.useFakeTimers();
  const { queries, source } = setup();
  const first = vi.fn(),
    second = vi.fn(),
    firstCanvas = vi.fn();
  const stopFirst = queries.observeSessions('doc', first, undefined, 'first');
  const stopCanvas = queries.observeSessions(
    'doc',
    firstCanvas,
    undefined,
    'first',
  );
  const stopSecond = queries.observeSessions(
    'doc',
    second,
    undefined,
    'second',
  );
  await vi.advanceTimersByTimeAsync(0);
  expect(source.sessions).toHaveBeenCalledTimes(2);
  await queries.sessions('doc', 'first');
  await queries.sessions('doc', 'second');
  expect(source.sessions).toHaveBeenCalledTimes(2);
  expect(source.sessions).toHaveBeenCalledWith(
    'doc',
    expect.any(AbortSignal),
    'first',
  );
  expect(source.sessions).toHaveBeenCalledWith(
    'doc',
    expect.any(AbortSignal),
    'second',
  );
  await queries.invalidateSessions('doc', 'first');
  expect(source.sessions).toHaveBeenCalledTimes(3);
  stopFirst();
  stopCanvas();
  stopSecond();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(source.sessions).toHaveBeenCalledTimes(3);
});

it.each([
  ['the window is hidden', () => focusManager.setFocused(false)],
  ['there is no network', () => onlineManager.setOnline(false)],
])(
  'learns of the end of work on this device while %s, and leaves the server alone',
  async (_, begin) => {
    vi.useFakeTimers();
    const { source, queries } = setup();
    let status: 'running' | 'completed' = 'running';
    source.sessions.mockImplementation(async () => [
      { ...summary, lastTurn: { turnId: 'turn', status } },
    ]);
    const seen = vi.fn();
    cleanups.push(
      queries.observeSessions('doc', seen, undefined, 'library'),
      queries.observeSessions('hosted', () => {}),
    );
    await vi.advanceTimersByTimeAsync(0);
    source.sessions.mockClear();
    begin();
    status = 'completed';
    await vi.advanceTimersByTimeAsync(3_100);
    expect(seen.mock.lastCall![0][0].lastTurn.status).toBe('completed');
    expect(source.sessions.mock.calls.map(([doc]) => doc)).toEqual(['doc']);
  },
);
