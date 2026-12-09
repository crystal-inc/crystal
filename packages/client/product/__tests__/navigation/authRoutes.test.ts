import { describe, expect, it } from 'vitest';
import type { ProjectId } from '@repo/workspace';
import {
  isAuthRoute,
  parseRoute,
  routeToPath,
  type Route,
} from '@/navigation/routes';

const projectId = (value: string) => value as ProjectId;

describe('auth and profile routes', () => {
  it('round-trips auth paths and the profile path', () => {
    const routes = [
      ['/auth/sign-in', { screen: 'sign-in' }],
      ['/auth/sign-up', { screen: 'sign-up' }],
      ['/auth/check-inbox', { screen: 'check-inbox' }],
      ['/auth/forgot-password', { screen: 'forgot-password' }],
      ['/profile', { screen: 'profile' }],
    ] satisfies ReadonlyArray<readonly [string, Route]>;

    for (const [path, route] of routes) {
      expect(parseRoute(path), path).toEqual(route);
      expect(routeToPath(route), path).toBe(path);
    }
  });

  it('never puts the check-inbox address into the URL', () => {
    expect(
      routeToPath({ screen: 'check-inbox', email: 'someone@example.com' }),
    ).toBe('/auth/check-inbox');
  });

  describe.each([
    ['/auth/confirm', 'confirm'],
    ['/auth/reset', 'reset-password'],
  ] as const)(
    '%s — the mailed link carries its token in the QUERY',
    (path, screen) => {
      it('round-trips ordinary and URL-encoded query tokens', () => {
        expect(parseRoute(path, '?token=abc123')).toEqual({
          screen,
          token: 'abc123',
        });
        expect(routeToPath({ screen, token: 'abc123' })).toBe(
          `${path}?token=abc123`,
        );

        const token = 'a+b/c=d';
        const query = `?${new URLSearchParams({ token })}`;
        expect(parseRoute(path, query)).toEqual({ screen, token });
        expect(routeToPath({ screen, token })).toBe(`${path}${query}`);
      });

      it('reports a truncated link as a null token rather than a different screen', () => {
        expect(parseRoute(path, '')).toEqual({ screen, token: null });
        expect(routeToPath({ screen, token: null })).toBe(path);
      });

      it('never reads a token from the path', () => {
        expect(parseRoute(`${path}/abc123`, '')).toEqual({
          screen: 'dashboard',
        });
      });
    },
  );

  it('falls back to the dashboard for an unknown /auth path', () => {
    expect(parseRoute('/auth/xyz')).toEqual({ screen: 'dashboard' });
    expect(parseRoute('/auth')).toEqual({ screen: 'dashboard' });
  });

  it('ignores a token query on non-auth routes', () => {
    const routes = [
      ['/', { screen: 'dashboard' }],
      ['/editor/w1', { screen: 'editor', workspaceId: 'w1' }],
      ['/bench/scene-1', { screen: 'bench', sceneId: 'scene-1' }],
      [
        '/projects/project-1',
        { screen: 'project', projectId: projectId('project-1') },
      ],
    ] satisfies ReadonlyArray<readonly [string, Route]>;

    for (const [path, route] of routes) {
      expect(parseRoute(path, '?token=1'), path).toEqual(route);
    }
  });
});

describe('isAuthRoute', () => {
  it('identifies the screens that belong to authentication', () => {
    const authRoutes = [
      { screen: 'sign-in' },
      { screen: 'sign-up' },
      { screen: 'check-inbox' },
      { screen: 'confirm', token: 't' },
      { screen: 'forgot-password' },
      { screen: 'reset-password', token: null },
    ] satisfies Route[];

    for (const route of authRoutes) {
      expect(isAuthRoute(route), route.screen).toBe(true);
    }
  });

  it('excludes profile, dashboard, editor, and project screens', () => {
    const otherRoutes = [
      { screen: 'profile' },
      { screen: 'dashboard' },
      { screen: 'editor', workspaceId: 'w1' },
      { screen: 'project', projectId: projectId('p1') },
    ] satisfies Route[];

    for (const route of otherRoutes) {
      expect(isAuthRoute(route), route.screen).toBe(false);
    }
  });
});
