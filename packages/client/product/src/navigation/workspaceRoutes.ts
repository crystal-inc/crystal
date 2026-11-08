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
  // Settings is shown in the catalog of the place it was opened from: leaving a local library
  // for Settings must not switch (and reload) the catalog under the window.
  if (route.screen === 'settings')
    return route.returnTo
      ? catalogSelectionForRoute(route.returnTo)
      : undefined;
  return 'libraryId' in route && route.libraryId
    ? { kind: 'local', libraryId: route.libraryId }
    : undefined;
}
/** Every route that names the library it belongs to: the screens of one catalog. */
type CatalogRoute = Route extends infer R
  ? R extends Route
    ? 'libraryId' extends keyof R
      ? R
      : never
    : never
  : never;

/**
 * The screens of a catalog, stated once and checked against the route type: a route that can carry
 * a `libraryId` and is missing here does not compile. A screen left out keeps no library, so moving
 * to it switches the catalog's key and reopens the catalog under the whole dashboard — Recents was
 * missing, and every visit flashed the loading screen.
 */
const CATALOG_SCREENS = {
  dashboard: true,
  editor: true,
  project: true,
  team: true,
  'team-settings': true,
  drafts: true,
  recents: true,
  favorites: true,
  'resource-trash': true,
  'shared-with-me': true,
} as const satisfies Record<CatalogRoute['screen'], true>;

function isCatalogRoute(route: Route): route is CatalogRoute {
  return Object.hasOwn(CATALOG_SCREENS, route.screen);
}

export function routeForCatalog(route: Route, origin?: WorkspaceOrigin): Route {
  if (origin?.kind !== 'local' || !isCatalogRoute(route)) return route;
  return { ...route, libraryId: route.libraryId ?? origin.libraryId };
}
