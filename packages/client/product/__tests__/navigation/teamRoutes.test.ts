import type { TeamId } from '@repo/workspace';
import { describe, expect, it } from 'vitest';
import { parseRoute, routeToPath, type Route } from '@/navigation/routes';

describe('independent team routes', () => {
  it('resolves standalone team and personal URLs without an organization', () => {
    const routes = [
      ['/teams/alpha', { screen: 'team', teamId: 'alpha' as TeamId }],
      ['/teams/settings', { screen: 'team', teamId: 'settings' as TeamId }],
      [
        '/teams/alpha/settings/members',
        {
          screen: 'team-settings',
          teamId: 'alpha' as TeamId,
          section: 'members',
        },
      ],
      ['/drafts', { screen: 'drafts' }],
      ['/shared-with-me', { screen: 'shared-with-me' }],
      ['/favorites', { screen: 'favorites' }],
      ['/trash', { screen: 'resource-trash' }],
    ] as const satisfies readonly (readonly [string, Route])[];
    for (const [path, route] of routes) {
      expect.soft(parseRoute(path), path).toEqual(route);
      expect.soft(routeToPath(route), route.screen).toBe(path);
    }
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
  it('preserves existing editor, conversation and project addresses', () => {
    const editor = parseRoute('/editor/file');
    expect(editor).toEqual({ screen: 'editor', workspaceId: 'file' });
    expect(routeToPath(editor)).toBe('/editor/file');

    const conversation = parseRoute('/editor/file/conversations/chat');
    expect(conversation).toEqual({
      screen: 'editor',
      workspaceId: 'file',
      conversationId: 'chat',
    });
    expect(routeToPath(conversation)).toBe('/editor/file/conversations/chat');

    const project = parseRoute('/projects/alpha');
    expect(project).toEqual({ screen: 'project', projectId: 'alpha' });
    expect(routeToPath(project)).toBe('/projects/alpha');
  });
});
