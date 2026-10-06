import type { ProjectId } from '@repo/workspace';

export type SettingsSection = 'profile' | 'appearance' | 'agents';

export type Route =
  | { screen: 'dashboard' }
  | { screen: 'project'; projectId: ProjectId }
  | { screen: 'editor'; workspaceId: string; conversationId?: string }
  | { screen: 'bench'; sceneId: string }
  | { screen: 'spike-tiling'; sceneId: string }
  | { screen: 'spike-integration' }
  | { screen: 'spike-rendercore-engine' }
  | { screen: 'spike-flip-gate' }
  // `notice` rides in memory only, like `check-inbox`'s address: it is what the reset screen hands
  // over on success, and a reload of the sign-in page has nothing left to announce.
  | { screen: 'sign-in'; notice?: 'password-changed' }
  | { screen: 'sign-up' }
  // The address rides in memory only, handed over by an in-app navigation right after sign-up —
  // an address in the URL would land in history, logs and `Referer`. A cold load has none.
  | { screen: 'check-inbox'; email?: string }
  // The mailed links open these two pages with the token in the QUERY; the server builds them
  // from `AUTH_APP_CONFIRM_URL` / `AUTH_APP_RESET_URL`, which must keep naming these paths.
  // `null` is a truncated or hand-typed link: the screen says so instead of sending a request
  // the server would refuse anyway.
  | { screen: 'confirm'; token: string | null }
  | { screen: 'forgot-password' }
  | { screen: 'reset-password'; token: string | null }
  | { screen: 'profile' }
  | {
      screen: 'settings';
      section: SettingsSection;
      returnTo?: SettingsReturnRoute;
    };

export type SettingsReturnRoute = Extract<
  Route,
  { screen: 'dashboard' | 'project' | 'editor' }
>;

export type AuthRoute = Extract<
  Route,
  {
    screen:
      | 'sign-in'
      | 'sign-up'
      | 'check-inbox'
      | 'confirm'
      | 'forgot-password'
      | 'reset-password';
  }
>;

const AUTH_SCREENS: ReadonlySet<Route['screen']> = new Set<AuthRoute['screen']>(
  [
    'sign-in',
    'sign-up',
    'check-inbox',
    'confirm',
    'forgot-password',
    'reset-password',
  ],
);

/**
 * The screens that exist only for a visitor WITHOUT a session. `profile` is not one of them: it
 * belongs to a signed-in account, so it is a product screen like any other.
 */
export function isAuthRoute(route: Route): route is AuthRoute {
  return AUTH_SCREENS.has(route.screen);
}

export type DashboardRoute = Extract<
  Route,
  { screen: 'dashboard' | 'project' }
>;

interface RoutePattern {
  match(path: string, query: string): Route | null;
}

const exact = <T extends Route>(path: string, route: T): RoutePattern => ({
  match: (candidate) => (candidate === path ? route : null),
});

const withToken = (
  path: string,
  screen: 'confirm' | 'reset-password',
): RoutePattern => ({
  match: (candidate, query) =>
    candidate === path
      ? { screen, token: new URLSearchParams(query).get('token') }
      : null,
});

const tokenPath = (path: string, token: string | null): string =>
  token === null ? path : `${path}?${new URLSearchParams({ token })}`;

const routePatterns: RoutePattern[] = [
  exact('/spike-integration', { screen: 'spike-integration' }),
  exact('/spike-rendercore-engine', { screen: 'spike-rendercore-engine' }),
  exact('/spike-flip-gate', { screen: 'spike-flip-gate' }),
  // `/auth/*` and `/profile` come before `editor`/`bench`/`projects` so none of those greedier
  // patterns can ever shadow them.
  exact('/auth/sign-in', { screen: 'sign-in' }),
  exact('/auth/sign-up', { screen: 'sign-up' }),
  exact('/auth/check-inbox', { screen: 'check-inbox' }),
  withToken('/auth/confirm', 'confirm'),
  exact('/auth/forgot-password', { screen: 'forgot-password' }),
  withToken('/auth/reset', 'reset-password'),
  exact('/profile', { screen: 'profile' }),
  exact('/settings', { screen: 'settings', section: 'profile' }),
  exact('/settings/profile', { screen: 'settings', section: 'profile' }),
  // Keep existing account-settings links pointing at the combined profile view.
  exact('/settings/account', { screen: 'settings', section: 'profile' }),
  exact('/settings/appearance', { screen: 'settings', section: 'appearance' }),
  exact('/settings/agents', { screen: 'settings', section: 'agents' }),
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

/**
 * `query` is the raw query string, leading `?` optional. Only the mailed-link screens read it;
 * every other route parses identically with or without one.
 */
export function parseRoute(path: string, query: string = ''): Route {
  for (const pattern of routePatterns) {
    const route = pattern.match(path, query);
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
    case 'sign-in':
      return '/auth/sign-in';
    case 'sign-up':
      return '/auth/sign-up';
    case 'check-inbox':
      return '/auth/check-inbox';
    case 'confirm':
      return tokenPath('/auth/confirm', route.token);
    case 'forgot-password':
      return '/auth/forgot-password';
    case 'reset-password':
      return tokenPath('/auth/reset', route.token);
    case 'profile':
      return '/profile';
    case 'settings':
      return `/settings/${route.section}`;
  }

  return assertNeverRoute(route);
}

export function assertNeverRoute(route: never): never {
  const screen = (route as { screen?: unknown }).screen;
  throw new Error(`Unknown product route: ${String(screen)}`);
}
