import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import type { CodeProjectLocalResult } from '@repo/api-contracts';
import type { LocalAiHost } from '@/platform/ClientHost';
import {
  codeProjectOptions,
  connectCodeProjectQueries,
  invalidateCodeProjectOptions,
} from '@/features/editor/core/queries/codeProjectQueries';

const clients: QueryClient[] = [];
afterEach(() => {
  clients.splice(0).forEach((client) => client.clear());
  vi.useRealTimers();
});
function fixture() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  clients.push(client);
  return client;
}
const projects = [
  { id: 'app', name: 'App', directory: '/tmp/app', workspaceId: 'one' },
];

it('reuses one account catalogue when palettes reopen or switch workspaces', async () => {
  const client = fixture();
  const codeProject = vi.fn(async () => ({ projects }));
  const first = new QueryObserver(
    client,
    codeProjectOptions('owner', 'one', { codeProject }),
  );
  const stop = first.subscribe(() => {});
  await first.refetch();
  stop();
  const reopened = new QueryObserver(
    client,
    codeProjectOptions('owner', 'two', { codeProject }),
  );
  const close = reopened.subscribe(() => {});
  expect(reopened.getCurrentResult().data).toEqual(projects);
  expect(codeProject).toHaveBeenCalledTimes(1);
  expect(codeProject).toHaveBeenCalledWith(
    'one',
    { action: 'list', allWorkspaces: true },
    expect.any(String),
    expect.any(AbortSignal),
  );
  close();
});

it('refreshes inactive metadata on the next open after a host mutation and unsubscribes', async () => {
  const client = fixture();
  const codeProject = vi.fn(async () => ({ projects: [...projects] }));
  const listeners = new Set<(ownerId: string) => void>();
  const disconnect = connectCodeProjectQueries(client, {
    onCodeProjectsChanged(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  });
  const options = codeProjectOptions('owner', 'one', { codeProject });
  await client.fetchQuery(options);
  codeProject.mockResolvedValue({
    projects: [
      ...projects,
      {
        id: 'new',
        name: 'Imported',
        directory: '/tmp/new',
        workspaceId: 'two',
      },
    ],
  });
  for (const listener of listeners) listener('owner');
  await vi.waitFor(() =>
    expect(client.getQueryState(options.queryKey)?.isInvalidated).toBe(true),
  );
  expect(await client.fetchQuery(options)).toHaveLength(2);
  expect(codeProject).toHaveBeenCalledTimes(2);
  disconnect?.();
  expect(listeners.size).toBe(0);
});

it('isolates owners and leaves another owner fresh after invalidation', async () => {
  const client = fixture();
  const codeProject = vi.fn(async () => ({ projects }));
  const one = codeProjectOptions('one', 'workspace', { codeProject });
  const two = codeProjectOptions('two', 'workspace', { codeProject });
  await client.fetchQuery(one);
  await client.fetchQuery(two);
  await invalidateCodeProjectOptions(client, 'one');
  await client.fetchQuery(two);
  expect(codeProject).toHaveBeenCalledTimes(2);
  await client.fetchQuery(one);
  expect(codeProject).toHaveBeenCalledTimes(3);
});

it('discards a late initial list after mutation and refreshes active observers', async () => {
  const client = fixture();
  let finish!: (result: CodeProjectLocalResult) => void;
  let pendingSignal!: AbortSignal;
  const codeProject = vi.fn<NonNullable<LocalAiHost['codeProject']>>(
    async (
      _workspace,
      _input,
      _operation,
      signal,
    ): Promise<CodeProjectLocalResult> => {
      if (codeProject.mock.calls.length === 1) {
        pendingSignal = signal!;
        return new Promise((resolve) => {
          finish = resolve;
        });
      }
      return {
        projects: [
          { id: 'new', name: 'New', directory: '/tmp/new', workspaceId: 'one' },
        ],
      };
    },
  );
  const options = codeProjectOptions('owner', 'one', { codeProject });
  const observer = new QueryObserver(client, options);
  const stop = observer.subscribe(() => {});
  await invalidateCodeProjectOptions(client, 'owner');
  expect(pendingSignal.aborted).toBe(true);
  finish({ projects });
  await vi.waitFor(() =>
    expect(observer.getCurrentResult().data?.[0]?.id).toBe('new'),
  );
  expect(client.getQueryData(options.queryKey)).toEqual([
    { id: 'new', name: 'New', directory: '/tmp/new', workspaceId: 'one' },
  ]);
  stop();
});

it('expires freshness and collects inactive account catalogues', async () => {
  vi.useFakeTimers();
  const client = fixture();
  const codeProject = vi.fn(async () => ({ projects }));
  const options = codeProjectOptions('owner', 'one', { codeProject });
  await client.fetchQuery(options);
  await vi.advanceTimersByTimeAsync(30_001);
  await client.fetchQuery(options);
  expect(codeProject).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(client.getQueryData(options.queryKey)).toBeUndefined();
});

it('refreshes a preparing catalogue until the new main project becomes ready', async () => {
  const client = fixture();
  const codeProject = vi.fn<NonNullable<LocalAiHost['codeProject']>>(
    async () => ({
      projects: [{ ...projects[0]!, status: 'preparing' }],
    }),
  );
  const options = codeProjectOptions('owner', 'one', { codeProject });
  await client.fetchQuery(options);
  const query = new QueryObserver(client, options).getCurrentQuery();
  const refreshInterval = options.refetchInterval;
  expect(typeof refreshInterval).toBe('function');
  if (typeof refreshInterval !== 'function') return;
  expect(refreshInterval(query)).toBeGreaterThan(0);

  codeProject.mockResolvedValue({
    projects: [{ ...projects[0]!, connected: true }],
  });
  await client.fetchQuery({ ...options, staleTime: 0 });
  expect(refreshInterval(query)).toBe(false);
});
