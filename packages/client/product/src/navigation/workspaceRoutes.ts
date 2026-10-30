import {
  parseWorkspaceRef,
  type WorkspaceRef,
  type WorkspaceOrigin,
  type ProjectId,
} from '@repo/workspace';
import type { Route } from './routes';
export function editorWorkspaceRef(
  route: Extract<Route, { screen: 'editor' }>,
  identity: { accountId: string; sessionId?: string; endpoint?: string },
): WorkspaceRef {
  if (route.libraryId)
    return parseWorkspaceRef({
      workspaceId: route.workspaceId,
      origin: {
        kind: 'local',
        libraryId: route.libraryId,
        accountId: identity.accountId,
      },
    });
  if (!identity.sessionId || !identity.endpoint)
    throw new Error('Hosted workspace identity is unavailable');
  return parseWorkspaceRef({
    workspaceId: route.workspaceId,
    origin: {
      kind: 'hosted',
      accountId: identity.accountId,
      sessionId: identity.sessionId,
      endpoint: identity.endpoint,
      ...(route.linkId ? { linkId: route.linkId } : {}),
    },
  });
}
export function workspaceRoute(
  ref: WorkspaceRef,
): Extract<Route, { screen: 'editor' }> {
  const parsed = parseWorkspaceRef(ref);
  return {
    screen: 'editor',
    workspaceId: parsed.workspaceId,
    ...(parsed.origin.kind === 'local'
      ? { libraryId: parsed.origin.libraryId }
      : parsed.origin.linkId
        ? { linkId: parsed.origin.linkId }
        : {}),
  };
}
export function projectRoute(
  projectId: ProjectId,
  origin?: WorkspaceOrigin,
): Extract<Route, { screen: 'project' }> {
  return {
    screen: 'project',
    projectId,
    ...(origin?.kind === 'local'
      ? { libraryId: origin.libraryId }
      : origin?.linkId
        ? { linkId: origin.linkId }
        : {}),
  };
}

export type CatalogSelection =
  | { kind: 'local'; libraryId: string }
  | { kind: 'unavailable' };
export function catalogSelectionForRoute(
  route: Route,
): CatalogSelection | undefined {
  if (route.screen === 'local-unavailable') return { kind: 'unavailable' };
  return 'libraryId' in route && route.libraryId
    ? { kind: 'local', libraryId: route.libraryId }
    : undefined;
}
export function routeForCatalog(route: Route, origin?: WorkspaceOrigin): Route {
  if (origin?.kind !== 'local') return route;
  switch (route.screen) {
    case 'dashboard':
    case 'editor':
    case 'project':
    case 'team':
    case 'team-settings':
    case 'drafts':
    case 'favorites':
    case 'resource-trash':
    case 'shared-with-me':
      return { ...route, libraryId: route.libraryId ?? origin.libraryId };
    default:
      return route;
  }
}
