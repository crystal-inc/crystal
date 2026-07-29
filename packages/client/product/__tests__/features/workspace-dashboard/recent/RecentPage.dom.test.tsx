import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Project, ProjectId, WorkspaceSummary } from '@repo/workspace';
import { APP_SHELL_BAR_HEIGHT } from '@/shared/app-shell';
import {
  createFakeWorkspaceCatalog,
  fakeTeamId,
  fakeUserId,
} from '../../workspace-catalog/fakeCatalog';
import {
  renderCollection,
  workspace,
} from '../workspace-collection/collectionPageTestUtils';

const projectId = 'project-1' as ProjectId;

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

describe('RecentPage', () => {
  it('renders Recent catalog workspaces in visit order without project entities or ambiguous actions', async () => {
    const fake = createFakeWorkspaceCatalog();
    const forbiddenProject: Project = {
      id: projectId,
      teamId: fakeTeamId,
      name: 'Project entity must not render',
      sortKey: 'a',
      createdBy: fakeUserId,
      updatedBy: fakeUserId,
      createdAt: 1,
      updatedAt: 1,
      trashedAt: null,
    };
    fake.catalog.listProjects = vi.fn(async () => [forbiddenProject]);
    fake.catalog.listWorkspaces = vi.fn(async (query) => {
      expect(query).toEqual({
        kind: 'recent',
        teamId: fakeTeamId,
        userId: fakeUserId,
      });
      return [
        workspace('newest-project-workspace', 'Newest project workspace', {
          location: {
            kind: 'project',
            teamId: fakeTeamId,
            projectId,
          },
          lastOpenedAt: 300,
        }),
        workspace('tie-first', 'Tie first', { lastOpenedAt: 200 }),
        workspace('tie-second', 'Tie second', { lastOpenedAt: 200 }),
        workspace('oldest-draft', 'Oldest draft', { lastOpenedAt: 100 }),
      ];
    });

    renderCollection('/recent', fake.catalog);

    await screen.findByRole('region', {
      name: 'Recent workspace collection',
    });
    await waitFor(() =>
      expect(fake.catalog.listWorkspaces).toHaveBeenCalledOnce(),
    );
    const grid = await screen.findByRole('list', {
      name: 'Recent workspaces',
    });
    expect(
      within(grid)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual([
      expect.stringContaining('Newest project workspace'),
      expect.stringContaining('Tie first'),
      expect.stringContaining('Tie second'),
      expect.stringContaining('Oldest draft'),
    ]);
    expect(fake.catalog.listProjects).not.toHaveBeenCalled();
    expect(screen.queryByText('Project entity must not render')).toBeNull();
    expect(
      screen.queryByRole('button', { name: /create workspace/i }),
    ).toBeNull();
    expect(screen.queryByRole('button', { name: /import/i })).toBeNull();
  });

  it.each([['/recent', 'Recent'] as const])(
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
      const pageTitle = within(collection).getByRole('heading', {
        level: 1,
        name: title,
      });
      const header = pageTitle.closest('header');
      const toolbar = within(collection).getByRole('toolbar', {
        name: `${title} actions`,
      });
      const content = loading.parentElement;

      expect(
        within(collection).getAllByRole('heading', { level: 1 }),
      ).toHaveLength(1);
      expect(header).toBe(collection.firstElementChild);
      expect(header?.style.height).toBe(`${APP_SHELL_BAR_HEIGHT}px`);
      expect(header?.classList.contains('-mx-6')).toBe(true);
      expect(collection.classList.contains('px-6')).toBe(true);
      expect(collection.classList.contains('pb-6')).toBe(true);
      expect(collection.classList.contains('py-6')).toBe(false);
      expect(toolbar.classList.contains('mt-4')).toBe(true);
      expect(content?.classList.contains('mt-6')).toBe(true);
      expect(header?.nextElementSibling).toBe(toolbar);
      expect(toolbar.nextElementSibling).toBe(content);
      expect(
        within(collection).getByRole('status', {
          name: `Loading ${title} workspaces`,
        }),
      ).toBe(loading);
    },
  );

  it.each([['/recent', 'Recent'] as const])(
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
});
