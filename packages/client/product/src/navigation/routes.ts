import type { ProjectId } from '@repo/workspace';

export type Route =
  | { screen: 'dashboard' }
  | { screen: 'project'; projectId: ProjectId }
  | { screen: 'editor'; workspaceId: string; conversationId?: string }
  | { screen: 'bench'; sceneId: string }
  | { screen: 'spike-tiling'; sceneId: string }
  | { screen: 'spike-integration' }
  | { screen: 'spike-rendercore-engine' }
  | { screen: 'spike-flip-gate' };

export type DashboardRoute = Extract<
  Route,
  { screen: 'dashboard' | 'project' }
>;

interface RoutePattern {
  match(path: string): Route | null;
}

const exact = <T extends Route>(path: string, route: T): RoutePattern => ({
  match: (candidate) => (candidate === path ? route : null),
});

const routePatterns: RoutePattern[] = [
  exact('/spike-integration', { screen: 'spike-integration' }),
  exact('/spike-rendercore-engine', { screen: 'spike-rendercore-engine' }),
  exact('/spike-flip-gate', { screen: 'spike-flip-gate' }),
  {
    match: (path) => {
      const match = path.match(/^\/spike-tiling\/(.+)$/);
      return match ? { screen: 'spike-tiling', sceneId: match[1]! } : null;
    },
  },
  {
    match: (path) => {
      const match = path.match(/^\/bench\/(.+)$/);
      return match ? { screen: 'bench', sceneId: match[1]! } : null;
    },
  },
  {
    match: (path) => {
      const match = path.match(/^\/editor\/([^/]+)\/conversations\/([^/]+)$/);
      return match
        ? {
            screen: 'editor',
            workspaceId: decodeURIComponent(match[1]!),
            conversationId: decodeURIComponent(match[2]!),
          }
        : null;
    },
  },
  {
    match: (path) => {
      const match = path.match(/^\/editor\/(.+)$/);
      return match
        ? { screen: 'editor', workspaceId: decodeURIComponent(match[1]!) }
        : null;
    },
  },
  {
    match: (path) => {
      const match = path.match(/^\/projects\/([^/]+)$/);
      return match
        ? { screen: 'project', projectId: match[1]! as ProjectId }
        : null;
    },
  },
  // The dashboard is one screen holding every collection, so it is the root
  // itself rather than a redirect to a named collection.
  exact('/', { screen: 'dashboard' }),
];

export function parseRoute(path: string): Route {
  for (const pattern of routePatterns) {
    const route = pattern.match(path);
    if (route) return route;
  }
  return { screen: 'dashboard' };
}

export function routeToPath(route: Route): string {
  switch (route.screen) {
    case 'dashboard':
      return '/';
    case 'project':
      return `/projects/${route.projectId}`;
    case 'editor':
      return route.conversationId
        ? `/editor/${encodeURIComponent(route.workspaceId)}/conversations/${encodeURIComponent(route.conversationId)}`
        : `/editor/${encodeURIComponent(route.workspaceId)}`;
    case 'bench':
      return `/bench/${route.sceneId}`;
    case 'spike-tiling':
      return `/spike-tiling/${route.sceneId}`;
    case 'spike-integration':
      return '/spike-integration';
    case 'spike-rendercore-engine':
      return '/spike-rendercore-engine';
    case 'spike-flip-gate':
      return '/spike-flip-gate';
  }

  return assertNeverRoute(route);
}

export function assertNeverRoute(route: never): never {
  const screen = (route as { screen?: unknown }).screen;
  throw new Error(`Unknown product route: ${String(screen)}`);
}
