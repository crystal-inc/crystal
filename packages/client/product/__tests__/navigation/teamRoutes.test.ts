import { describe, expect, it } from 'vitest';
import { parseRoute, routeToPath, type Route } from '@/navigation/routes';

describe('independent team routes', () => {
  it.each([
    ['/teams/alpha', { screen: 'team', teamId: 'alpha' }],
    ['/teams/settings', { screen: 'team', teamId: 'settings' }],
    [
      '/teams/alpha/settings/members',
      { screen: 'team-settings', teamId: 'alpha', section: 'members' },
    ],
    ['/drafts', { screen: 'drafts' }],
    ['/shared-with-me', { screen: 'shared-with-me' }],
    ['/favorites', { screen: 'favorites' }],
    ['/trash', { screen: 'resource-trash' }],
  ])('resolves %s without an organization', (path, route) => {
    expect(parseRoute(path)).toEqual(route);
    expect(routeToPath(route as Route)).toBe(path);
  });
  it('resolves actual server share aliases and keeps the presented credential', () => {
    expect(parseRoute('/workspace/file%20one', '?linkId=proof')).toEqual({
      screen: 'editor',
      workspaceId: 'file one',
      linkId: 'proof',
    });
    expect(parseRoute('/project/project%20one', '?linkId=proof')).toEqual({
      screen: 'project',
      projectId: 'project one',
      linkId: 'proof',
    });
  });
  it('keeps invitation credentials in fragments when serializing', () => {
    const route = parseRoute('/invitations', '?token=mail-proof');
    expect(route).toEqual({ screen: 'invitation', token: 'mail-proof' });
    expect(routeToPath(route)).toBe('/invitations#token=mail-proof');
  });
  it('preserves existing editor conversation and project addresses', () => {
    expect(parseRoute('/editor/file/conversations/chat')).toEqual({
      screen: 'editor',
      workspaceId: 'file',
      conversationId: 'chat',
    });
    expect(parseRoute('/projects/alpha')).toEqual({
      screen: 'project',
      projectId: 'alpha',
    });
  });
});
