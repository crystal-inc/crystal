import { queryOptions as defineQuery } from '@tanstack/react-query';
import type { TeamId, WorkspaceQuery } from '@repo/workspace';
import type { WorkspaceCatalogContextValue } from '../context/WorkspaceCatalogContext';
import { workspaceCatalogQueryKeys } from './queryKeys';

/**
 * How each list of the catalog is read and cached. The hooks and a read made before their screen
 * mounts (`useHomePreparation`) share these, so the screen finds exactly what was read for it.
 */
type Context = WorkspaceCatalogContextValue;

const scopeOf = ({ scopeKey, hosted }: Context) =>
  scopeKey ?? hosted?.scope.key;

/** A resource's own key inside the catalog's cache. */
export function catalogResourceKey(
  { origin, scopeKey }: Context,
  key: readonly unknown[],
) {
  return workspaceCatalogQueryKeys.resource(
    key,
    origin?.kind === 'local' ? scopeKey : undefined,
  );
}

export function teamsQuery(context: Context) {
  const { catalog, hosted, identity, queryOptions } = context;
  return defineQuery({
    queryKey: catalogResourceKey(context, [
      'teams',
      hosted?.scope.key ?? identity.userId,
    ]),
    queryFn: () => catalog.listTeams(),
    ...queryOptions,
  });
}

export function currentTeamQuery(context: Context) {
  const { catalog, identity, queryOptions } = context;
  return defineQuery({
    queryKey: workspaceCatalogQueryKeys.currentTeam(
      identity.userId,
      scopeOf(context),
    ),
    queryFn: () => catalog.getCurrentTeam(),
    ...queryOptions,
  });
}

export function projectsQuery(context: Context, teamId: TeamId | null) {
  const { catalog, queryOptions } = context;
  return defineQuery({
    queryKey: workspaceCatalogQueryKeys.projects(teamId, scopeOf(context)),
    queryFn: () => catalog.listProjects(teamId as TeamId),
    ...queryOptions,
  });
}

export function collectionQuery(context: Context, query: WorkspaceQuery) {
  const { catalog, queryOptions } = context;
  return defineQuery({
    queryKey: workspaceCatalogQueryKeys.collection(query, scopeOf(context)),
    queryFn: () => catalog.listWorkspaces(query),
    ...queryOptions,
  });
}
