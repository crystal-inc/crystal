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
  it.each([
    ['/auth/sign-in', { screen: 'sign-in' }],
    ['/auth/sign-up', { screen: 'sign-up' }],
    ['/auth/check-inbox', { screen: 'check-inbox' }],
    ['/auth/forgot-password', { screen: 'forgot-password' }],
    ['/profile', { screen: 'profile' }],
  ] satisfies ReadonlyArray<readonly [string, Route]>)(
    'round-trips %s',
    (path, route) => {
      expect(parseRoute(path)).toEqual(route);
      expect(routeToPath(route)).toBe(path);
    },
  );

  it('never puts the check-inbox address into the URL', () => {
    expect(
      routeToPath({ screen: 'check-inbox', email: 'someone@example.com' }),
    ).toBe('/auth/check-inbox');
  });

  describe.each([
    ['/auth/confirm', 'confirm'],
    ['/auth/reset', 'reset-password'],
  ] as const)('%s — the mailed link carries its token in the QUERY', (path, screen) => {
    it('keeps the token from the query', () => {
      expect(parseRoute(path, '?token=abc123')).toEqual({
        screen,
        token: 'abc123',
      });
    });

    it('keeps a token that needs URL decoding intact', () => {
      const token = 'a+b/c=d';
      const query = `?${new URLSearchParams({ token })}`;
      expect(parseRoute(path, query)).toEqual({ screen, token });
      expect(routeToPath({ screen, token })).toBe(`${path}${query}`);
    });

    it('round-trips path and query', () => {
      expect(routeToPath({ screen, token: 'abc123' })).toBe(
        `${path}?token=abc123`,
      );
      expect(
        parseRoute(path, new URL(`http://x${path}?token=abc123`).search),
      ).toEqual({ screen, token: 'abc123' });
    });

    it('reports a truncated link as a null token rather than a different screen', () => {
      expect(parseRoute(path, '')).toEqual({ screen, token: null });
      expect(routeToPath({ screen, token: null })).toBe(path);
    });

    it('never reads a token from the path', () => {
      expect(parseRoute(`${path}/abc123`, '')).toEqual({ screen: 'dashboard' });
    });
  });

  it('falls back to the dashboard for an unknown /auth path', () => {
    expect(parseRoute('/auth/xyz')).toEqual({ screen: 'dashboard' });
    expect(parseRoute('/auth')).toEqual({ screen: 'dashboard' });
  });

  it.each([
    ['/', '?token=1', { screen: 'dashboard' }],
    ['/editor/w1', '?token=1', { screen: 'editor', workspaceId: 'w1' }],
    ['/bench/scene-1', '?token=1', { screen: 'bench', sceneId: 'scene-1' }],
    [
      '/projects/project-1',
      '?token=1',
      { screen: 'project', projectId: projectId('project-1') },
    ],
  ] satisfies ReadonlyArray<readonly [string, string, Route]>)(
    'a query never changes the existing route %s',
    (path, query, route) => {
      expect(parseRoute(path, query)).toEqual(route);
    },
  );
});

describe('isAuthRoute', () => {
  it.each([
    { screen: 'sign-in' },
    { screen: 'sign-up' },
    { screen: 'check-inbox' },
    { screen: 'confirm', token: 't' },
    { screen: 'forgot-password' },
    { screen: 'reset-password', token: null },
  ] satisfies Route[])('treats $screen as an auth screen', (route) => {
    expect(isAuthRoute(route)).toBe(true);
  });

  it.each([
    { screen: 'profile' },
    { screen: 'dashboard' },
    { screen: 'editor', workspaceId: 'w1' },
    { screen: 'project', projectId: projectId('p1') },
  ] satisfies Route[])('does not treat $screen as an auth screen', (route) => {
    expect(isAuthRoute(route)).toBe(false);
  });
});
