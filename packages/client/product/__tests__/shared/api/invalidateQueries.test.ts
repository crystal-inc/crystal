import { describe, expect, it } from 'vitest';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import {
  invalidateQueriesIncludingInFlight,
  refreshQueriesAfterWrite,
} from '@/shared/api/invalidateQueries';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * A list is refetched, the screen showing it goes away, and the change it
 * should show lands while that refetch is still under way (a file is created,
 * the editor opens it and records the visit).
 */
async function changeDuringUnobservedFetch(
  invalidate: (client: QueryClient) => Promise<void>,
) {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  let answer!: (value: string) => void;
  let calls = 0;
  const observer = new QueryObserver(client, {
    queryKey: ['catalog', 'recent'],
    queryFn: () => {
      calls += 1;
      return calls === 1
        ? Promise.resolve('before')
        : new Promise<string>((resolve) => (answer = resolve));
    },
  });
  const stop = observer.subscribe(() => {});
  await settle();
  client.invalidateQueries({ queryKey: ['catalog'] });
  stop();
  await invalidate(client);
  answer('read before the change');
  await settle();
  return client.getQueryCache().find({ queryKey: ['catalog', 'recent'] })!;
}

describe('invalidateQueriesIncludingInFlight', () => {
  it('keeps a change that lands while an unobserved fetch is under way', async () => {
    const query = await changeDuringUnobservedFetch((client) =>
      invalidateQueriesIncludingInFlight(client, ['catalog']),
    );
    expect(query.isStale()).toBe(true);
  });

  it('is needed: a plain invalidation is lost when that fetch settles', async () => {
    const query = await changeDuringUnobservedFetch((client) =>
      client.invalidateQueries({ queryKey: ['catalog'] }),
    );
    expect(query.isStale()).toBe(false);
  });

  it('stops listening once the fetch settles', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { staleTime: Infinity, retry: false } },
    });
    let answer!: (value: string) => void;
    client.prefetchQuery({
      queryKey: ['catalog', 'drafts'],
      queryFn: () => new Promise<string>((resolve) => (answer = resolve)),
    });
    const cache = client.getQueryCache();
    const listening = () =>
      (cache as unknown as { listeners: Set<unknown> }).listeners.size;
    const before = listening();
    await invalidateQueriesIncludingInFlight(client, ['catalog']);
    expect(listening()).toBe(before + 1);
    answer('done');
    await settle();
    expect(listening()).toBe(before);
    expect(cache.find({ queryKey: ['catalog', 'drafts'] })!.isStale()).toBe(
      true,
    );
  });
});

it('refreshes after a write during the first observed read', async () => {
  const client = new QueryClient();
  const queryKey = ['device-agent-setup', 'clients'];
  let answer!: (value: string) => void;
  let reads = 0;
  const observer = new QueryObserver(client, {
    queryKey,
    queryFn: () =>
      ++reads === 1
        ? new Promise<string>((resolve) => (answer = resolve))
        : Promise.resolve('configured'),
  });
  const stop = observer.subscribe(() => {});
  try {
    await refreshQueriesAfterWrite(client, { queryKey, exact: true });
    answer('absent');
    await settle();
    expect(reads).toBe(2);
    expect(observer.getCurrentResult().data).toBe('configured');
  } finally {
    stop();
    client.clear();
  }
});
