import { queryOptions, type QueryClient } from '@tanstack/react-query';
import type {
  CodeProjectLocalResult,
  CodeProjectScopeBinding,
} from '@repo/api-contracts';
import type { LocalAiHost } from '@/platform/ClientHost';

export const codeProjectQueryKey = (ownerId: string | null) =>
  ['local-code-projects', ownerId] as const;

export type LocalWorkspaceProject = Extract<
  CodeProjectLocalResult,
  { workspaceProjects: unknown }
>['workspaceProjects'][number];

/** Native mutations invalidate all of the account's catalogue views. */
export function codeProjectOptions(
  ownerId: string | null,
  workspaceId: string,
  host: Pick<LocalAiHost, 'codeProject' | 'bindCodeProjectScope'> | undefined,
  view?: {
    mode: 'workspace' | 'all';
    scopeKey?: string;
    binding?: CodeProjectScopeBinding;
    ready: boolean;
  },
) {
  const scoped = !!host?.bindCodeProjectScope && view !== undefined;
  const workspace = view?.mode === 'workspace';
  const queryKey = scoped
    ? [...codeProjectQueryKey(ownerId), view.mode, workspaceId, view.scopeKey ?? null]
    : codeProjectQueryKey(ownerId);
  return queryOptions({
    queryKey,
    enabled: ownerId !== null && !!host?.codeProject && (!scoped || view.ready),
    queryFn: async ({ signal }): Promise<LocalWorkspaceProject[]> => {
      signal.throwIfAborted();
      if (ownerId === null || !host?.codeProject) return [];
      const result = await host.codeProject(
        workspaceId,
        scoped && workspace
          ? { action: 'list_workspace' }
          : { action: 'list', allWorkspaces: true },
        crypto.randomUUID(),
        signal,
        ...(view?.binding ? [view.binding] : []),
      );
      signal.throwIfAborted();
      if ('workspaceProjects' in result) return result.workspaceProjects;
      if ('projects' in result) return result.projects;
      throw new Error('The project catalogue is unavailable.');
    },
    refetchInterval: ({ state }) =>
      state.data?.some((project) => project.status === 'preparing')
        ? 1000
        : false,
    staleTime: 30_000,
    ...(scoped &&
      workspace && {
        refetchOnMount: 'always' as const,
        refetchOnWindowFocus: 'always' as const,
      }),
    gcTime: 5 * 60_000,
  });
}

export async function invalidateCodeProjectOptions(
  client: QueryClient,
  ownerId: string,
) {
  const queryKey = codeProjectQueryKey(ownerId);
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
