import { queryOptions, type QueryClient } from '@tanstack/react-query';
import type { LocalAiHost } from '@/platform/ClientHost';

const projectKey = (ownerId: string | null) =>
  ['local-code-projects', ownerId] as const;

/** App QueryClient owns account metadata: 30s freshness and 5min inactive GC.
 * Native metadata changes invalidate the owner, even while the palette is closed.
 * Workspace is request routing only: this catalogue includes all of the owner's workspaces.
 */
export function codeProjectOptions(
  ownerId: string | null,
  workspaceId: string,
  host: Pick<LocalAiHost, 'codeProject'> | undefined,
) {
  return queryOptions({
    queryKey: projectKey(ownerId),
    enabled: ownerId !== null && !!host?.codeProject,
    queryFn: async ({ signal }) => {
      signal.throwIfAborted();
      if (ownerId === null || !host?.codeProject) return [];
      const result = await host.codeProject(
        workspaceId,
        { action: 'list', allWorkspaces: true },
        crypto.randomUUID(),
        signal,
      );
      signal.throwIfAborted();
      return 'projects' in result ? result.projects : [];
    },
    refetchInterval: ({ state }) =>
      state.data?.some((project) => project.status === 'preparing')
        ? 1000
        : false,
    staleTime: 30_000,
    gcTime: 5 * 60_000,
  });
}

export async function invalidateCodeProjectOptions(
  client: QueryClient,
  ownerId: string,
) {
  const queryKey = projectKey(ownerId);
  // Cancel even the first pending list: its snapshot can predate this mutation.
  await client.cancelQueries({ queryKey });
  await client.invalidateQueries({ queryKey });
}

export function connectCodeProjectQueries(
  client: QueryClient,
  host: Pick<LocalAiHost, 'onCodeProjectsChanged'> | undefined,
) {
  return host?.onCodeProjectsChanged?.((ownerId) => {
    void invalidateCodeProjectOptions(client, ownerId);
  });
}
