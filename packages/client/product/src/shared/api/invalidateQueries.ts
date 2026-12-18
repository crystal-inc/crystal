import type {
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

/**
 * Invalidate every query under `queryKey`, including one whose fetch is
 * already under way while nothing observes it.
 *
 * A fetch that settles resets its query's invalidation, so the change that
 * invalidated it during the fetch would be lost: with a long stale time the
 * answer read before the change stays fresh, and a screen mounting later
 * shows it. Such a query is invalidated again once that fetch settles. An
 * observed query needs nothing more: its invalidation restarts the fetch.
 */
export async function invalidateQueriesIncludingInFlight(
  client: QueryClient,
  queryKey: QueryKey,
): Promise<void> {
  const cache = client.getQueryCache();
  const inFlight = new Set(
    cache
      .findAll({ queryKey, fetchStatus: 'fetching' })
      .filter((query) => !query.isActive()),
  );
  if (inFlight.size) {
    const unsubscribe = cache.subscribe((event) => {
      const removed = event.type === 'removed';
      if (
        !inFlight.has(event.query) ||
        (!removed && event.query.state.fetchStatus === 'fetching')
      )
        return;
      inFlight.delete(event.query);
      if (!inFlight.size) unsubscribe();
      if (removed) return;
      // Resolves even when the refetch fails: no throwOnError.
      client.invalidateQueries({
        queryKey: event.query.queryKey,
        exact: true,
      });
    });
  }
  await client.invalidateQueries({ queryKey });
}
