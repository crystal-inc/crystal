export type Route =
  | { screen: 'agent' }
  | { screen: 'recent' }
  | { screen: 'drafts' }
  | { screen: 'projects' }
  | { screen: 'project'; projectId: string }
  | { screen: 'editor'; workspaceId: string }
  | { screen: 'bench'; sceneId: string }
  | { screen: 'spike-tiling'; sceneId: string }
  | { screen: 'spike-integration' }
  | { screen: 'spike-rendercore-engine' }
  | { screen: 'spike-flip-gate' };

interface RoutePattern {
  match(path: string): Route | null;
  toPath(route: Route): string | null;
}

const exact = <T extends Route>(path: string, route: T): RoutePattern => ({
  match: (candidate) => (candidate === path ? route : null),
  toPath: (candidate) => (candidate.screen === route.screen ? path : null),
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
    toPath: (route) =>
      route.screen === 'spike-tiling' ? `/spike-tiling/${route.sceneId}` : null,
  },
  {
    match: (path) => {
      const match = path.match(/^\/bench\/(.+)$/);
      return match ? { screen: 'bench', sceneId: match[1]! } : null;
    },
    toPath: (route) =>
      route.screen === 'bench' ? `/bench/${route.sceneId}` : null,
  },
  {
    match: (path) => {
      const match = path.match(/^\/editor\/(.+)$/);
      return match ? { screen: 'editor', workspaceId: match[1]! } : null;
    },
    toPath: (route) =>
      route.screen === 'editor' ? `/editor/${route.workspaceId}` : null,
  },
  {
    match: (path) => {
      const match = path.match(/^\/projects\/([^/]+)$/);
      return match ? { screen: 'project', projectId: match[1]! } : null;
    },
    toPath: (route) =>
      route.screen === 'project' ? `/projects/${route.projectId}` : null,
  },
  exact('/recent', { screen: 'recent' }),
  exact('/drafts', { screen: 'drafts' }),
  exact('/projects', { screen: 'projects' }),
  exact('/', { screen: 'agent' }),
  {
    match: () => ({ screen: 'agent' }),
    toPath: () => null,
  },
];

export function parseRoute(path: string): Route {
  for (const pattern of routePatterns) {
    const route = pattern.match(path);
    if (route) return route;
  }
  return { screen: 'agent' };
}

export function routeToPath(route: Route): string {
  for (const pattern of routePatterns) {
    const path = pattern.toPath(route);
    if (path !== null) return path;
  }
  return '/';
}
