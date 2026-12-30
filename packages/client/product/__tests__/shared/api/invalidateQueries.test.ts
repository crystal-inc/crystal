import { describe, expect, it, onTestFinished } from 'vitest';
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

/** A screen shows a list for the first time, and its reads answer when the test says so. */
function firstObservedRead(meta?: { remote: boolean }) {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  const queryKey = ['catalog', 'recent'];
  const reads: { answer(value: string): void; fail(): void }[] = [];
  const observer = new QueryObserver(client, {
    queryKey,
    meta,
    queryFn: () =>
      new Promise<string>((resolve, reject) =>
        reads.push({ answer: resolve, fail: () => reject(new Error('down')) }),
      ),
  });
  onTestFinished(observer.subscribe(() => {}));
  onTestFinished(() => client.clear());
  return { client, observer, reads };
}

describe('a change during the first read of a list on screen', () => {
  it('is read once that first answer is there', async () => {
    const { client, observer, reads } = firstObservedRead();
    invalidateQueriesIncludingInFlight(client, ['catalog']);
    await settle();
    expect(reads).toHaveLength(1);
    reads[0]!.answer('before the change');
    await settle();
    // The first answer is on screen while the list is read again.
    expect(observer.getCurrentResult().data).toBe('before the change');
    expect(reads).toHaveLength(2);
    reads[1]!.answer('with the change');
    await settle();
    expect(observer.getCurrentResult().data).toBe('with the change');
    expect(reads).toHaveLength(2);
  });

  it('is read once for twenty changes', async () => {
    const { client, observer, reads } = firstObservedRead();
    for (let change = 0; change < 20; change++) {
      invalidateQueriesIncludingInFlight(client, ['catalog']);
      await settle();
    }
    reads[0]!.answer('before the changes');
    await settle();
    expect(reads).toHaveLength(2);
    reads[1]!.answer('with the changes');
    await settle();
    expect(observer.getCurrentResult().data).toBe('with the changes');
    expect(reads).toHaveLength(2);
  });

  it('does not ask again when the read fails', async () => {
    const { client, observer, reads } = firstObservedRead();
    invalidateQueriesIncludingInFlight(client, ['catalog']);
    reads[0]!.fail();
    await settle();
    expect(observer.getCurrentResult().isError).toBe(true);
    expect(reads).toHaveLength(1);
  });

  it('does not ask again when the read is cancelled, as at a sign-out', async () => {
    const { client, reads } = firstObservedRead();
    invalidateQueriesIncludingInFlight(client, ['catalog']);
    await client.cancelQueries();
    reads[0]!.answer('of the account that left');
    await settle();
    expect(reads).toHaveLength(1);
  });

  it('costs no second request when the list comes from a server', async () => {
    const { client, observer, reads } = firstObservedRead({ remote: true });
    invalidateQueriesIncludingInFlight(client, ['catalog']);
    reads[0]!.answer('before the change');
    await settle();
    expect(reads).toHaveLength(1);
    // With an answer there, the next change is read as always.
    invalidateQueriesIncludingInFlight(client, ['catalog']);
    reads[1]!.answer('with both changes');
    await settle();
    expect(observer.getCurrentResult().data).toBe('with both changes');
    expect(reads).toHaveLength(2);
  });

  it('is followed for each read on its own', async () => {
    const { client, reads } = firstObservedRead();
    invalidateQueriesIncludingInFlight(client, ['catalog']);
    reads[0]!.answer('one');
    await settle();
    reads[1]!.answer('two');
    await settle();
    client.resetQueries({ queryKey: ['catalog'] });
    await settle();
    invalidateQueriesIncludingInFlight(client, ['catalog']);
    reads[2]!.answer('three');
    await settle();
    expect(reads).toHaveLength(4);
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
