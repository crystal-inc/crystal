import type {
  Query,
  QueryClient,
  QueryFilters,
  QueryKey,
} from '@tanstack/react-query';

/** Re-read after a write, including when the first read is still in flight. */
export async function refreshQueriesAfterWrite(
  client: QueryClient,
  filters: QueryFilters,
): Promise<void> {
  await client.cancelQueries(filters);
  await client.invalidateQueries(filters);
}

/** Reads under way that an earlier invalidation already waits for: a burst of them asks once. */
const awaited = new WeakSet<Query>();

/**
 * Whether an invalidation is lost on a query whose fetch is under way. It
 * restarts that fetch only when something observes the query and it has data.
 *
 * A first read from a server (`meta.remote`) stays as it is: recording the
 * visit of the file a start opens would otherwise send most requests of that
 * start twice. The change shows with the next one there.
 */
function losesInvalidation(query: Query): boolean {
  if (!query.isActive()) return true;
  return query.state.data === undefined && !query.meta?.remote;
}

/**
 * Invalidate every query under `queryKey`, including one whose fetch is
 * already under way and would lose the invalidation.
 *
 * A fetch that settles resets its query's invalidation, so the change that
 * invalidated it during the fetch would be lost: with a long stale time the
 * answer read before the change stays fresh, and a screen keeps showing it.
 * Such a query is invalidated again once that fetch settles. A first answer is
 * therefore shown as soon as it is there, and then read once more.
 */
export async function invalidateQueriesIncludingInFlight(
  client: QueryClient,
  queryKey: QueryKey,
): Promise<void> {
  const cache = client.getQueryCache();
  const inFlight = new Set(
    cache
      .findAll({ queryKey, fetchStatus: 'fetching' })
      .filter((query) => losesInvalidation(query) && !awaited.has(query)),
  );
  if (inFlight.size) {
    inFlight.forEach((query) => awaited.add(query));
    const unsubscribe = cache.subscribe(({ query, type }) => {
      const removed = type === 'removed';
      if (
        !inFlight.has(query) ||
        (!removed && query.state.fetchStatus === 'fetching')
      )
        return;
      inFlight.delete(query);
      awaited.delete(query);
      if (!inFlight.size) unsubscribe();
      // A first read that failed or was cancelled left no old answer to replace.
      if (removed || query.state.data === undefined) return;
      // Resolves even when the refetch fails: no throwOnError.
      client.invalidateQueries({ queryKey: query.queryKey, exact: true });
    });
  }
  await client.invalidateQueries({ queryKey });
}
