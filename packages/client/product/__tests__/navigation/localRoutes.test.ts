import { editorWorkspaceRef } from '@/navigation/workspaceRoutes';
import { describe, expect, it } from 'vitest';
import { parseRoute, routeToPath } from '@/navigation/routes';
describe('explicit local routes', () => {
  it('local_route_never_becomes_hosted', () => {
    const parsed = parseRoute(
      '/local/libraries/library-a/workspaces/document-one',
    );
    expect(parsed).toEqual({
      screen: 'editor',
      libraryId: 'library-a',
      workspaceId: 'document-one',
    });
    expect(routeToPath(parsed)).toBe(
      '/local/libraries/library-a/workspaces/document-one',
    );
  });
  it('keeps the library on project and library-home links', () => {
    for (const path of [
      '/local/libraries/library-a/projects/project-one',
      '/local/libraries/library-a',
    ])
      expect(routeToPath(parseRoute(path))).toBe(path);
  });
  it('never applies a hosted link credential to a local document', () => {
    expect(
      parseRoute(
        '/local/libraries/library-a/workspaces/document-one',
        '?linkId=hosted-proof',
      ),
    ).toEqual({
      screen: 'editor',
      libraryId: 'library-a',
      workspaceId: 'document-one',
    });
  });
  it('keeps malformed local addresses on an unavailable local route', () => {
    for (const path of [
      '/local/libraries/%2E%2E/workspaces/doc',
      '/local/libraries/library-a/workspaces/%2Foutside',
      '/local/libraries/library-a/workspaces/%',
      '/local/libraries/library-a/unrecognized',
    ])
      expect(parseRoute(path).screen).toBe('local-unavailable');
  });
  it('preserves the meaning and serialized form of existing hosted links', () => {
    expect(
      parseRoute('/workspace/document-one', '?linkId=presented-link'),
    ).toEqual({
      screen: 'editor',
      workspaceId: 'document-one',
      linkId: 'presented-link',
    });
    expect(
      routeToPath({
        screen: 'editor',
        workspaceId: 'document-one',
        linkId: 'presented-link',
      }),
    ).toBe('/editor/document-one?linkId=presented-link');
  });
});
it('captures local and hosted editor origins from explicit routes', () => {
  const identity = {
    accountId: 'account-a',
    sessionId: 'current-session',
    endpoint: 'https://api.example.test/',
  };
  expect(
    editorWorkspaceRef(
      { screen: 'editor', libraryId: 'library-a', workspaceId: 'same-id' },
      identity,
    ),
  ).toEqual({
    workspaceId: 'same-id',
    origin: { kind: 'local', accountId: 'account-a', libraryId: 'library-a' },
  });
  expect(
    editorWorkspaceRef({ screen: 'editor', workspaceId: 'same-id' }, identity)
      .origin,
  ).toEqual({
    kind: 'hosted',
    accountId: 'account-a',
    sessionId: 'current-session',
    endpoint: 'https://api.example.test/',
  });
  expect(() =>
    editorWorkspaceRef(
      { screen: 'editor', workspaceId: 'same-id' },
      { accountId: 'account-a' },
    ),
  ).toThrow();
});

it('keeps catalog navigation and copied links in the acquired library', async () => {
  const { routeForCatalog, catalogSelectionForRoute } =
    await import('@/navigation/workspaceRoutes');
  const origin = {
    kind: 'local',
    libraryId: 'library-a',
    accountId: 'account-a',
  } as const;
  for (const route of [
    { screen: 'dashboard' },
    { screen: 'drafts' },
    // Missing from the catalog's routes, Recents reopened the catalog on every
    // visit, so the whole dashboard flashed its loading screen.
    { screen: 'recents' },
    { screen: 'shared-with-me' },
    { screen: 'favorites' },
    { screen: 'resource-trash' },
    { screen: 'editor', workspaceId: 'same-id' },
  ] as const) {
    const local = routeForCatalog(route, origin);
    expect(parseRoute(routeToPath(local))).toEqual({
      ...route,
      libraryId: 'library-a',
    });
    expect(catalogSelectionForRoute(local)).toEqual({
      kind: 'local',
      libraryId: 'library-a',
    });
  }
  expect(catalogSelectionForRoute({ screen: 'local-unavailable' })).toEqual({
    kind: 'unavailable',
  });
  expect(
    catalogSelectionForRoute({ screen: 'editor', workspaceId: 'same-id' }),
  ).toBeUndefined();
});

it('keeps the catalog of the place Settings was opened from', async () => {
  const { catalogSelectionForRoute } =
    await import('@/navigation/workspaceRoutes');
  // Opening Settings from a local library must not switch (and reload) the catalog under it.
  expect(
    catalogSelectionForRoute({
      screen: 'settings',
      section: 'appearance',
      returnTo: { screen: 'drafts', libraryId: 'library-a' },
    }),
  ).toEqual({ kind: 'local', libraryId: 'library-a' });
  expect(
    catalogSelectionForRoute({ screen: 'settings', section: 'profile' }),
  ).toBeUndefined();
});
