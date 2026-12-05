import { describe, expect, it } from 'vitest';
import { parseRoute, routeToPath, type Route } from '@/navigation/routes';

describe('product routes', () => {
  it('preserves the published Settings destinations', () => {
    const routes = [
      ['/settings/profile', { screen: 'settings', section: 'profile' }],
      ['/settings/appearance', { screen: 'settings', section: 'appearance' }],
      ['/settings/agents', { screen: 'settings', section: 'agents' }],
    ] as const satisfies readonly (readonly [string, Route])[];
    for (const [path, route] of routes) {
      expect.soft(parseRoute(path), path).toEqual(route);
      expect.soft(routeToPath(route), route.section).toBe(path);
    }
  });

  it('preserves the developer scene and integration addresses', () => {
    const routes = [
      ['/bench/scene-1', { screen: 'bench', sceneId: 'scene-1' }],
      ['/spike-tiling/scene-2', { screen: 'spike-tiling', sceneId: 'scene-2' }],
      ['/spike-integration', { screen: 'spike-integration' }],
      ['/spike-rendercore-engine', { screen: 'spike-rendercore-engine' }],
      ['/spike-flip-gate', { screen: 'spike-flip-gate' }],
    ] as const satisfies readonly (readonly [string, Route])[];
    for (const [path, route] of routes) {
      expect.soft(parseRoute(path), path).toEqual(route);
      expect.soft(routeToPath(route), route.screen).toBe(path);
    }
  });

  it('falls back to the dashboard for an unknown path', () => {
    expect(parseRoute('/not-a-real-screen')).toEqual({ screen: 'dashboard' });
    expect(parseRoute('/')).toEqual({ screen: 'dashboard' });
    expect(routeToPath({ screen: 'dashboard' })).toBe('/');
  });

  it('opens the combined profile from settings root and old account links', () => {
    for (const path of ['/settings', '/settings/account']) {
      const route = parseRoute(path);
      expect(route).toEqual({ screen: 'settings', section: 'profile' });
      expect(routeToPath(route)).toBe('/settings/profile');
    }
  });

  it('rejects an unknown typed route instead of silently navigating home', () => {
    expect(() => routeToPath({ screen: 'unknown' } as never)).toThrow(
      'Unknown product route: unknown',
    );
  });
});
