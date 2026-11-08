import { act, cleanup, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { useAgentModels } from '@/features/agent/queries/useAgentModels';
import type { AgentModelCatalog } from '@/features/agent/application/agentSessionService';
import {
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
      async (_signal: AbortSignal): Promise<AgentModelCatalog> => ({
        models: [],
        diagnostics: [],
      }),
    ),
    sessions: vi.fn(
      async (
        _doc: string,
        _signal: AbortSignal,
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
it('shares cached and pending reads between imperative callers and React Query observers', async () => {
  const { client, source, queries } = setup();
  const observer = new QueryObserver(client, queries.modelsOptions());
  const stop = observer.subscribe(() => {});
  await queries.models();
  await queries.models();
  expect(source.models).toHaveBeenCalledOnce();
  stop();
  await queries.sessions('doc');
  await queries.sessions('doc');
  expect(source.sessions).toHaveBeenCalledOnce();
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
it('invalidates metadata after writes without dropping the current list', async () => {
  const { source, queries } = setup();
  await queries.sessions('doc');
  queries.invalidateSessions('doc');
  expect(queries.sessionsRevision('doc')).not.toBe('0:0');
  source.sessions.mockResolvedValue([]);
  expect(await queries.sessions('doc')).toEqual([]);
  expect(source.sessions).toHaveBeenCalledTimes(2);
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

it('rekeys mounted model readers immediately when their origin generation retires', async () => {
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
  act(() => queries.clear());
  await screen.findByText('Second origin');
  expect(source.models).toHaveBeenCalledTimes(2);
});

it('does not report ordinary pending or cancelled discovery as an owner reset', async () => {
  const { queries, source } = setup();
  let finish!: (value: readonly AgentSessionSummary[]) => void;
  source.sessions.mockImplementationOnce(
    async () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const notify = vi.fn();
  const release = queries.observeSessions('doc', notify, () => true);
  expect(notify).not.toHaveBeenCalled();
  await queries.invalidateSessions('doc');
  expect(notify.mock.calls.some(([value]) => value === undefined)).toBe(false);
  queries.clear();
  expect(notify.mock.calls.some(([value]) => value === undefined)).toBe(true);
  finish([summary]);
  release();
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

it('invalidates active hosted and local model catalogues after provider discovery', async () => {
  const { queries, source, client } = setup();
  const hosted = new QueryObserver(client, queries.modelsOptions());
  const local = new QueryObserver(
    client,
    queries.modelsOptions('doc', 'library'),
  );
  const stopHosted = hosted.subscribe(() => {});
  const stopLocal = local.subscribe(() => {});
  await queries.models();
  await queries.models('doc', 'library');
  expect(source.models).toHaveBeenCalledTimes(2);
  await queries.invalidateModels();
  expect(source.models).toHaveBeenCalledTimes(4);
  stopHosted();
  stopLocal();
});
