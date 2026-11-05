import type { QueryClient } from '@tanstack/react-query';
import type { RepositoryHost } from '@/platform/RepositoryHost';
import type { GithubRepositoryReads } from '../core/githubRepositoryPicker';

/** App QueryClient owns metadata: session/account keys, 60s freshness, 5min GC.
 * Auth retirement clears the app cache; explicit login, auth failures and Refresh clear this scope.
 * Credentials, authorization attempts and imports are never cached.
 */
export function createGithubRepositoryQueries(
  client: QueryClient,
  host: RepositoryHost,
  principalScope: readonly [
    userId: string | undefined,
    sessionId: string | undefined,
  ],
): GithubRepositoryReads {
  const root = ['local-repositories', ...principalScope] as const;
  const statusKey = [...root, 'status'] as const;
  const catalogueKey = (accountId: number) =>
    [...root, 'repositories', accountId] as const;
  function read<T>(
    queryKey: readonly unknown[],
    readHost: (signal: AbortSignal) => Promise<T>,
    signal: AbortSignal,
  ) {
    signal.throwIfAborted();
    // The app query owns this read; hiding a tab can share its pending result.
    // Query removal/account retirement still aborts the native operation.
    return client
      .fetchQuery({
        queryKey,
        staleTime: 60_000,
        gcTime: 5 * 60_000,
        retry: false,
        queryFn: async ({ signal: querySignal }) => {
          querySignal.throwIfAborted();
          const result = await readHost(querySignal);
          querySignal.throwIfAborted();
          return result;
        },
      })
      .then((result) => {
        signal.throwIfAborted();
        return result;
      });
  }
  return {
    status: (signal) =>
      read(statusKey, (active) => host.status(active), signal),
    cachedStatus: () => client.getQueryData(statusKey),
    repositories: (accountId, signal) =>
      read(
        catalogueKey(accountId),
        async (active) => {
          const result = await host.repositories(active);
          if (result.account.id !== accountId)
            throw new Error('REPOSITORY_ACCOUNT_CHANGED');
          return result;
        },
        signal,
      ),
    cachedRepositories: (accountId) =>
      client.getQueryData(catalogueKey(accountId)),
    clear() {
      client.removeQueries({ queryKey: root });
    },
  };
}
