import type {
  LocalIdentity,
  TeamId,
  WorkspaceQuery,
  WorkspaceSummary,
} from '@repo/workspace';
import {
  useWorkspaceCatalog,
  useWorkspaceCollections,
} from '@/features/workspace-catalog';
import { useTeams } from '@/features/teams/queries/useTeams';

/**
 * Every file this person has opened, most recent first: their drafts, each of their teams'
 * files and files shared with them. A team's Recent holds only that team's files, so the
 * home screen asks for each scope rather than for the selected team alone.
 */
export function useAllRecentWorkspaces() {
  const { identity } = useWorkspaceCatalog();
  const teams = useTeams();
  const recent = useWorkspaceCollections(
    allRecentQueries(identity, teams.data),
    openedMostRecentFirst,
  );
  return {
    data: recent.data,
    isPending: teams.isPending || recent.isPending,
    isError: teams.isError || recent.isError,
    refetch: () => Promise.all([teams.refetch(), recent.refetch()]),
  };
}

/** The scopes `useAllRecentWorkspaces` reads. */
export function allRecentQueries(
  { userId }: LocalIdentity,
  teams: readonly { id: TeamId }[] = [],
): WorkspaceQuery[] {
  return [
    { kind: 'recent', teamId: null, userId },
    ...teams.map((team): WorkspaceQuery => ({
      kind: 'recent',
      teamId: team.id,
      userId,
    })),
    { kind: 'shared-with-me', userId },
  ];
}

/** One list out of what those scopes answered. */
export function openedMostRecentFirst(
  collections: readonly (readonly WorkspaceSummary[] | undefined)[],
): WorkspaceSummary[] {
  const byId = new Map<string, WorkspaceSummary>();
  for (const workspace of collections.flatMap((items) => items ?? []))
    if (workspace.trashedAt === null && workspace.lastOpenedAt !== null)
      byId.set(workspace.id, workspace);
  return [...byId.values()].sort(
    (left, right) => (right.lastOpenedAt ?? 0) - (left.lastOpenedAt ?? 0),
  );
}
