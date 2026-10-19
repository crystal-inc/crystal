import type { ProjectId, TeamId } from '@repo/workspace';

export type SettingsSection = 'profile' | 'appearance' | 'agents';

export type Route =
  | { screen: 'dashboard' }
  | { screen: 'team'; teamId: TeamId }
  | { screen: 'team-settings'; teamId: TeamId; section: string }
  | { screen: 'drafts' }
  | { screen: 'shared-with-me' }
  | { screen: 'favorites' }
  | { screen: 'resource-trash' }
  | { screen: 'invitation'; token: string | null }
  | { screen: 'project'; projectId: ProjectId; linkId?: string }
  | {
      screen: 'editor';
      workspaceId: string;
      conversationId?: string;
      linkId?: string;
    }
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
  {
    screen:
      | 'dashboard'
      | 'project'
      | 'editor'
      | 'team'
      | 'team-settings'
      | 'drafts'
      | 'shared-with-me'
      | 'favorites'
      | 'resource-trash';
  }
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
  {
    screen:
      | 'dashboard'
      | 'project'
      | 'team'
      | 'team-settings'
      | 'drafts'
      | 'shared-with-me'
      | 'favorites'
      | 'resource-trash';
  }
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
  exact('/drafts', { screen: 'drafts' }),
  exact('/shared-with-me', { screen: 'shared-with-me' }),
  exact('/favorites', { screen: 'favorites' }),
  exact('/trash', { screen: 'resource-trash' }),
  {
    match: (path) => {
      const match = /^\/teams\/([^/]+)(?:\/settings(?:\/([^/]+))?)?$/.exec(
        path,
      );
      if (!match) return null;
      const teamId = decodeURIComponent(match[1]!) as TeamId;
      return path !== `/teams/${match[1]}`
        ? {
            screen: 'team-settings',
            teamId,
            section: decodeURIComponent(match[2] ?? 'general'),
          }
        : { screen: 'team', teamId };
    },
  },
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
        ? {
            screen: 'project',
            projectId: decodeURIComponent(match[1]!) as ProjectId,
          }
        : null;
    },
  },
  // The dashboard is one screen holding every collection, so it is the root
  // itself rather than a redirect to a named collection.
  exact('/', { screen: 'dashboard' }),
];

/**
 * The host supplies path, query and fragment. Resource credentials remain navigation
 * context; the authenticated server decides access. Invitation serialization uses fragments.
 */
export function parseRoute(
  path: string,
  query: string = '',
  hash: string = '',
): Route {
  if (path === '/invitations') {
    const tokens = new URLSearchParams(query).getAll('token');
    const fragment = new URLSearchParams(hash.replace(/^#/, '')).getAll(
      'token',
    );
    const values = tokens.length ? tokens : fragment;
    return {
      screen: 'invitation',
      token:
        values.length === 1 && values[0] && values[0].length <= 256
          ? values[0]
          : null,
    };
  }
  const alias = /^\/(workspace|project)\/([^/]+)$/.exec(path);
  if (alias)
    path = `/${alias[1] === 'workspace' ? 'editor' : 'projects'}/${alias[2]}`;
  const links = new URLSearchParams(query).getAll('linkId');
  const linkId =
    links.length === 1 &&
    links[0] &&
    links[0].length <= 512 &&
    !/[\r\n]/.test(links[0])
      ? links[0]
      : undefined;
  for (const pattern of routePatterns) {
    const route = pattern.match(path, query);
    if (route)
      return (route.screen === 'editor' || route.screen === 'project') && linkId
        ? { ...route, linkId }
        : route;
  }
  return { screen: 'dashboard' };
}

export function routeToPath(route: Route): string {
  switch (route.screen) {
    case 'dashboard':
      return '/';
    case 'team':
      return `/teams/${encodeURIComponent(route.teamId)}`;
    case 'team-settings':
      return `/teams/${encodeURIComponent(route.teamId)}/settings/${encodeURIComponent(route.section)}`;
    case 'drafts':
      return '/drafts';
    case 'shared-with-me':
      return '/shared-with-me';
    case 'favorites':
      return '/favorites';
    case 'resource-trash':
      return '/trash';
    case 'invitation':
      return route.token
        ? `/invitations#${new URLSearchParams({ token: route.token })}`
        : '/invitations';
    case 'project':
      return `/projects/${encodeURIComponent(route.projectId)}${route.linkId ? `?${new URLSearchParams({ linkId: route.linkId })}` : ''}`;
    case 'editor':
      return (
        (route.conversationId
          ? `/editor/${encodeURIComponent(route.workspaceId)}/conversations/${encodeURIComponent(route.conversationId)}`
          : `/editor/${encodeURIComponent(route.workspaceId)}`) +
        (route.linkId
          ? `?${new URLSearchParams({ linkId: route.linkId })}`
          : '')
      );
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
