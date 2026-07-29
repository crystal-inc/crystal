import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceSummary } from '@repo/workspace';
import {
  createFakeWorkspaceCatalog,
  fakeTeamId,
  fakeUserId,
} from '../../workspace-catalog/fakeCatalog';
import {
  renderCollection,
  workspace,
} from '../workspace-collection/collectionPageTestUtils';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

describe('DraftsPage', () => {
  it('asks the catalog for current-user Drafts and renders different results', async () => {
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listWorkspaces = vi.fn(async (query) => {
      expect(query).toEqual({
        kind: 'drafts',
        teamId: fakeTeamId,
        userId: fakeUserId,
      });
      return [
        workspace('current-user-draft', 'Current user draft'),
        workspace('another-current-user-draft', 'Another current user draft'),
      ];
    });

    renderCollection('/drafts', fake.catalog);

    await screen.findByRole('region', {
      name: 'Drafts workspace collection',
    });
    await waitFor(() =>
      expect(fake.catalog.listWorkspaces).toHaveBeenCalledOnce(),
    );
    const grid = await screen.findByRole('list', {
      name: 'Draft workspaces',
    });
    expect(within(grid).getByText('Current user draft')).toBeTruthy();
    expect(within(grid).getByText('Another current user draft')).toBeTruthy();
    expect(screen.queryByText('Newest project workspace')).toBeNull();
  });

  it.each([['/drafts', 'Drafts'] as const])(
    'exposes an accessible loading state for %s',
    async (path, title) => {
      const fake = createFakeWorkspaceCatalog();
      fake.catalog.listWorkspaces = vi.fn(
        () => new Promise<readonly WorkspaceSummary[]>(() => undefined),
      );

      renderCollection(path, fake.catalog);

      const loading = await screen.findByRole('status', {
        name: `Loading ${title} workspaces`,
      });
      const collection = screen.getByRole('region', {
        name: `${title} workspace collection`,
      });
      expect(
        within(collection).getAllByRole('heading', {
          level: 1,
          name: title,
        }),
      ).toHaveLength(1);
      expect(
        within(collection).getByRole('status', {
          name: `Loading ${title} workspaces`,
        }),
      ).toBe(loading);
    },
  );

  it.each([['/drafts', 'Drafts'] as const])(
    'surfaces a collection error for %s and retries the real catalog query',
    async (path, title) => {
      const user = userEvent.setup();
      const fake = createFakeWorkspaceCatalog();
      fake.catalog.listWorkspaces = vi
        .fn()
        .mockRejectedValueOnce(new Error('catalog unavailable'))
        .mockResolvedValueOnce([
          workspace('recovered-workspace', 'Recovered workspace'),
        ]);

      renderCollection(path, fake.catalog);

      const alert = await screen.findByRole('alert');
      const collection = screen.getByRole('region', {
        name: `${title} workspace collection`,
      });
      expect(
        within(collection).getAllByRole('heading', {
          level: 1,
          name: title,
        }),
      ).toHaveLength(1);
      expect(within(collection).getByRole('alert')).toBe(alert);
      expect(alert.textContent).toContain(`Couldn't load ${title}`);
      await user.click(
        within(alert).getByRole('button', { name: 'Try again' }),
      );

      expect(await screen.findByText('Recovered workspace')).toBeTruthy();
      await waitFor(() =>
        expect(fake.catalog.listWorkspaces).toHaveBeenCalledTimes(2),
      );
    },
  );

  it('gives populated Recent and Drafts the same public collection semantics while keeping actions in the Drafts toolbar', async () => {
    const recentFake = createFakeWorkspaceCatalog();
    recentFake.catalog.listWorkspaces = vi.fn(async () => [
      workspace('recent-card', 'Recent card', { lastOpenedAt: 20 }),
    ]);
    const recentView = renderCollection('/recent', recentFake.catalog);
    await screen.findByRole('region', {
      name: 'Recent workspace collection',
    });
    const recentGrid = await screen.findByRole('list', {
      name: 'Recent workspaces',
    });
    const settledRecentPage = screen.getByRole('region', {
      name: 'Recent workspace collection',
    });
    expect(
      within(settledRecentPage).getByRole('heading', { name: 'Recent' }),
    ).toBeTruthy();
    const recentToolbar = within(settledRecentPage).getByRole('toolbar', {
      name: 'Recent actions',
    });
    expect(recentToolbar.children).toHaveLength(0);
    expect(within(settledRecentPage).getByRole('list')).toBe(recentGrid);
    const recentCard = within(recentGrid).getByRole('listitem');
    expect(
      within(recentCard).getByRole('link', {
        name: 'Open Recent card, Draft',
      }),
    ).toBeTruthy();
    recentView.unmount();

    const draftsFake = createFakeWorkspaceCatalog();
    draftsFake.catalog.listWorkspaces = vi.fn(async () => [
      workspace('draft-card', 'Draft card'),
    ]);
    renderCollection('/drafts', draftsFake.catalog);
    await screen.findByRole('region', {
      name: 'Drafts workspace collection',
    });
    const draftsGrid = await screen.findByRole('list', {
      name: 'Draft workspaces',
    });

    const settledDraftsPage = screen.getByRole('region', {
      name: 'Drafts workspace collection',
    });
    expect(
      within(settledDraftsPage).getByRole('heading', { name: 'Drafts' }),
    ).toBeTruthy();
    const draftsToolbar = within(settledDraftsPage).getByRole('toolbar', {
      name: 'Drafts actions',
    });
    expect(
      within(draftsToolbar).getByRole('button', {
        name: 'Create Workspace',
      }),
    ).toBeTruthy();
    expect(
      within(draftsToolbar).getByRole('button', { name: 'Import .fig' }),
    ).toBeTruthy();
    expect(
      within(draftsToolbar).getByRole('button', { name: 'Import from web' }),
    ).toBeTruthy();
    expect(within(settledDraftsPage).getByRole('list')).toBe(draftsGrid);
    const draftsCard = within(draftsGrid).getByRole('listitem');
    expect(
      within(draftsCard).getByRole('link', {
        name: 'Open Draft card, Draft',
      }),
    ).toBeTruthy();
  });

  it('uses distinct empty copy and keeps Draft creation available', async () => {
    const recentFake = createFakeWorkspaceCatalog();
    renderCollection('/recent', recentFake.catalog);
    expect(
      await screen.findByText('No recently opened workspaces'),
    ).toBeTruthy();
    const recentCollection = screen.getByRole('region', {
      name: 'Recent workspace collection',
    });
    expect(
      within(recentCollection).getByRole('heading', { name: 'Recent' }),
    ).toBeTruthy();
    expect(
      within(recentCollection).getByText('No recently opened workspaces'),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: /create your first workspace/i }),
    ).toBeNull();
    cleanup();

    const draftsFake = createFakeWorkspaceCatalog();
    renderCollection('/drafts', draftsFake.catalog);
    expect(await screen.findByText('No drafts yet')).toBeTruthy();
    const draftsCollection = screen.getByRole('region', {
      name: 'Drafts workspace collection',
    });
    expect(
      within(draftsCollection).getByRole('heading', { name: 'Drafts' }),
    ).toBeTruthy();
    expect(within(draftsCollection).getByText('No drafts yet')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Create your first workspace' }),
    ).toBeTruthy();
  });
});
