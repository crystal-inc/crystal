import { useMutation } from '@tanstack/react-query';
import type { SetCurrentTeamResult, TeamId } from '@repo/workspace';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';
import { useWorkspaceCatalogInvalidation } from '../queries/useWorkspaceCatalogInvalidation';

/**
 * Switch the Team in context.
 *
 * Every Team-scoped read — projects, drafts, recents, the current Team itself —
 * is keyed on the catalog, so one invalidation is what makes the whole surface
 * follow the new context. The open workspace document is untouched: switching
 * Teams selects a context, it never moves a document or its Tokens.
 *
 * The port answers a refused switch structurally, so a `MissingTeam` result is
 * surfaced to the caller rather than swallowed — and nothing is invalidated,
 * because nothing moved.
 */
export function useSetCurrentTeamMutation() {
  const { catalog, mutationOptions } = useWorkspaceCatalog();
  const invalidateCatalogQueries = useWorkspaceCatalogInvalidation();
  return useMutation({
    mutationFn: (teamId: TeamId): Promise<SetCurrentTeamResult> =>
      catalog.setCurrentTeam(teamId),
    onSuccess: async (result) => {
      if (result.ok) await invalidateCatalogQueries();
    },
    ...mutationOptions,
  });
}
