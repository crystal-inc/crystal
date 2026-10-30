import { createTestProductComposition } from '@test/features/product-access/_testProductComposition';
import '../../onboarding/_existingAccountRpc';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  Project,
  ProjectId,
  WorkspaceCatalog,
  WorkspaceId,
  WorkspaceLocation,
  WorkspaceSummary,
} from '@repo/workspace';
import { ProductApp } from '@/ProductApp';
import { createTestProductServices } from '@test/features/product-access/_testProductComposition';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
  fakeUserId,
} from '../../workspace-catalog/_fakeCatalog';
import { signedInProductAuth } from '../../auth/_testProductRuntime';

const editorScreen = vi.hoisted(() =>
  vi.fn(({ workspaceId }: { workspaceId: string }) => (
    <h1>{`Editor ${workspaceId}`}</h1>
  )),
);

vi.mock('@/features/editor/templates/primary', () => ({
  PrimaryLayout: editorScreen,
}));

const location: WorkspaceLocation = {
  kind: 'project',
  teamId: fakeTeamId,
  projectId: fakeProjectId,
};

function project(id: string, name: string): Project {
  return {
    id: id as ProjectId,
    teamId: fakeTeamId,
    name,
    sortKey: id,
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt: 2,
    trashedAt: null,
  };
}

function workspace(id: string, name: string): WorkspaceSummary {
  return {
    id: id as WorkspaceId,
    name,
    location,
    sortKey: id,
    thumbnail: null,
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt: 2,
    trashedAt: null,
    lastOpenedAt: 10,
  };
}

function renderDashboard(catalog: WorkspaceCatalog) {
  window.history.replaceState(null, '', '/');
  const localServices = createTestProductServices();
  return render(
    <ProductApp
      composition={createTestProductComposition({
        screens: { editor: editorScreen },
        services: {
          auth: signedInProductAuth(),
          agent: localServices.agent,
          workspaceCatalog: {
            ...localServices.workspaceCatalog,
            createWorkspaceCatalog: async () => catalog,
          },
          workspacePreview: localServices.workspacePreview,
        },
      })}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

describe('Dashboard page', () => {
  it('shows recents and projects together on the root screen', async () => {
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listProjects = vi.fn(async () => [
      project(fakeProjectId, 'Launch'),
    ]);
    fake.catalog.listWorkspaces = vi.fn(async (query) =>
      query.kind === 'recent' ? [workspace('atlas', 'Atlas')] : [],
    );

    renderDashboard(fake.catalog);

    // Recents fill the screen; projects live in the SIDEBAR, which is on
    // every dashboard screen — a project is one click from anywhere, not
    // only from a band on this one.
    expect(await screen.findByText('Atlas')).toBeTruthy();
    const recents = screen.getByRole('region', { name: 'Recents' });
    const sidebar = screen.getByRole('navigation', {
      name: 'Dashboard navigation',
    });

    expect(within(recents).getByText('Atlas')).toBeTruthy();
    expect(
      within(sidebar).getByRole('button', { name: 'Launch' }),
    ).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Projects' })).toBeNull();
    // Identity anchors the sidebar's foot — the signed-in account, and its menu.
    const account = within(sidebar).getByRole('button', {
      name: 'Account menu',
    });
    expect(within(account).getByText('test@crystal.local')).toBeTruthy();
    // No route title in the bar: the page's first section IS its title.
    expect(
      screen.getByRole('heading', { level: 1, name: 'Recents' }),
    ).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Dashboard' })).toBeNull();
  });

  it('states the collection is empty rather than hiding the section', async () => {
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listProjects = vi.fn(async () => []);
    fake.catalog.listWorkspaces = vi.fn(async () => []);

    renderDashboard(fake.catalog);

    expect(
      await screen.findByText('Files you open will appear here.'),
    ).toBeTruthy();
    // With no projects the sidebar still offers the way to make one.
    const sidebar = screen.getByRole('navigation', {
      name: 'Dashboard navigation',
    });
    expect(
      within(sidebar).getByRole('button', { name: 'New project' }),
    ).toBeTruthy();
  });

  it('offers project creation from the sidebar', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listProjects = vi.fn(async () => []);
    fake.catalog.listWorkspaces = vi.fn(async () => []);

    renderDashboard(fake.catalog);

    const sidebar = await screen.findByRole('navigation', {
      name: 'Dashboard navigation',
    });
    await user.click(
      await within(sidebar).findByRole('button', { name: 'New project' }),
    );

    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('marks the open screen in the sidebar', async () => {
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.listProjects = vi.fn(async () => [
      project(fakeProjectId, 'Launch'),
    ]);
    fake.catalog.listWorkspaces = vi.fn(async () => []);

    renderDashboard(fake.catalog);
    const sidebar = await screen.findByRole('navigation', {
      name: 'Dashboard navigation',
    });

    const recents = within(sidebar).getByRole('button', { name: 'Recents' });
    expect(recents.getAttribute('aria-current')).toBe('page');
    const launch = await within(sidebar).findByRole('button', {
      name: 'Launch',
    });
    expect(launch.getAttribute('aria-current')).toBeNull();
  });
});
