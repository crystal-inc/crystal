import { describe, expect, it } from 'vitest';
import type { ProjectId } from '@repo/workspace';
import { parseRoute, routeToPath, type Route } from '@/navigation/routes';

// `ProjectId` is a compile-time brand with no runtime constructor, so the cast
// is how the identifier is minted everywhere — including `navigation/routes.ts`.
const projectId = (value: string) => value as ProjectId;

describe('product routes', () => {
  it.each([
    ['/', { screen: 'dashboard' }],
    ['/settings/profile', { screen: 'settings', section: 'profile' }],
    ['/settings/appearance', { screen: 'settings', section: 'appearance' }],
    ['/settings/agents', { screen: 'settings', section: 'agents' }],
    [
      '/projects/project-1',
      { screen: 'project', projectId: projectId('project-1') },
    ],
    ['/editor/workspace-1', { screen: 'editor', workspaceId: 'workspace-1' }],
    [
      '/editor/workspace-1/conversations/conversation-1',
      {
        screen: 'editor',
        workspaceId: 'workspace-1',
        conversationId: 'conversation-1',
      },
    ],
    ['/bench/scene-1', { screen: 'bench', sceneId: 'scene-1' }],
    ['/spike-tiling/scene-2', { screen: 'spike-tiling', sceneId: 'scene-2' }],
    ['/spike-integration', { screen: 'spike-integration' }],
    ['/spike-rendercore-engine', { screen: 'spike-rendercore-engine' }],
    ['/spike-flip-gate', { screen: 'spike-flip-gate' }],
  ] satisfies ReadonlyArray<readonly [string, Route]>)(
    'round-trips %s',
    (path, route) => {
      expect(parseRoute(path)).toEqual(route);
      expect(routeToPath(route)).toBe(path);
    },
  );

  it('falls back to the dashboard for an unknown path', () => {
    expect(parseRoute('/not-a-real-screen')).toEqual({ screen: 'dashboard' });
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
