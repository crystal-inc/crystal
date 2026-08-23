import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceCatalog, WorkspaceSummary } from '@repo/workspace';
import { ProductApp } from '@/ProductApp';
import { createLocalProductServices } from '@/createLocalProductServices';
import {
  createFakeWorkspaceCatalog,
  fakeTeamId,
  fakeUserId,
} from './features/workspace-catalog/_fakeCatalog';

/**
 * The editor route, composed by `ProductApp` itself.
 *
 * Every provider here comes from the real application composition — that is the
 * whole point. A top-bar test that mounts its own catalog provider passes
 * exactly when production fails, because production is where the provider might
 * not be. Only the canvas is substituted: it needs WASM and a GL surface, and
 * it is not what decides which contexts the route publishes.
 */
vi.mock('@/features/editor/templates/primary', async () => {
  const { TopBarWorkspace } =
    await import('@/features/editor/templates/primary/TopBarWorkspace');
  return {
    PrimaryLayout: () => (
      <header aria-label='Editor titlebar'>
        <TopBarWorkspace panelCloseVisible={false} />
      </header>
    ),
  };
});

vi.mock('@repo/ui-kit/feedback/Toaster', () => ({
  Toaster: () => null,
}));

const workspaceId = 'workspace-1';

function summary(name: string): WorkspaceSummary {
  return {
    id: workspaceId as WorkspaceSummary['id'],
    name,
    location: { kind: 'draft', teamId: fakeTeamId, ownerId: fakeUserId },
    sortKey: 'a',
    thumbnail: null,
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt: 1,
    trashedAt: null,
    lastOpenedAt: 2,
  };
}

function renderEditorRoute(
  createWorkspaceCatalog: () => Promise<WorkspaceCatalog>,
) {
  window.history.replaceState(null, '', `/editor/${workspaceId}`);
  const localServices = createLocalProductServices();

  return render(
    <ProductApp
      composition={{
        screens: {},
        services: {
          workspaceCatalog: {
            ...localServices.workspaceCatalog,
            createWorkspaceCatalog,
          },
          workspacePreview: localServices.workspacePreview,
        },
      }}
    />,
  );
}

function renderWithCatalog() {
  const fake = createFakeWorkspaceCatalog();
  vi.mocked(fake.catalog.listWorkspaces).mockResolvedValue([
    summary('Landing page'),
  ]);
  return { ...renderEditorRoute(async () => fake.catalog), ...fake };
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  vi.clearAllMocks();
});

describe('ProductApp editor route composition', () => {
  it('mounts the editor with every context its own chrome consumes', async () => {
    renderWithCatalog();

    // Rendering at all is the assertion: a context the route fails to publish
    // throws out of the consuming hook and takes the whole route down.
    expect(
      await screen.findByRole('banner', { name: 'Editor titlebar' }),
    ).toBeTruthy();
    expect(await screen.findByText('Landing page')).toBeTruthy();
  });

  it('uses the compact titlebar rhythm for the workspace identity', async () => {
    renderWithCatalog();

    const name = await screen.findByText('Landing page');
    const identity = name.parentElement;
    const cluster = identity?.parentElement;
    const folder = identity?.querySelector('svg');

    expect(cluster?.style.marginLeft).toBe('112px');
    expect(identity?.classList.contains('gap-1.5')).toBe(true);
    expect(name.classList.contains('text-label')).toBe(true);
    expect(folder?.getAttribute('width')).toBe('16');
    expect(folder?.getAttribute('height')).toBe('16');
    expect(folder?.getAttribute('stroke-width')).toBe('1.5');
  });

  it('places the back control after the traffic lights and spaces the folder after it', async () => {
    renderWithCatalog();

    const back = await screen.findByRole('button', {
      name: 'Back to dashboard',
    });
    const cluster = back.parentElement;
    const identity = back.nextElementSibling;

    expect(cluster?.style.marginLeft).toBe('112px');
    expect(cluster?.firstElementChild).toBe(back);
    expect(identity?.classList.contains('ml-3')).toBe(true);
    expect(identity?.firstElementChild?.tagName.toLowerCase()).toBe('svg');
  });

  it('returns to the Agent dashboard from the editor titlebar', async () => {
    const user = userEvent.setup();
    renderWithCatalog();

    await user.click(
      await screen.findByRole('button', { name: 'Back to dashboard' }),
    );

    await waitFor(() => expect(window.location.pathname).toBe('/'));
  });

  it('renames the open workspace from the editor top bar', async () => {
    const user = userEvent.setup();
    const { catalog } = renderWithCatalog();

    await user.click(await screen.findByText('Landing page'));
    const field = await screen.findByRole('textbox', {
      name: 'Workspace name',
    });
    expect(field.classList.contains('h-7')).toBe(true);
    expect(field.classList.contains('text-label')).toBe(true);
    expect(field.classList.contains('rounded-[9px]')).toBe(true);
    await user.clear(field);
    await user.type(field, 'Renamed{Enter}');

    await waitFor(() =>
      expect(catalog.renameWorkspace).toHaveBeenCalledWith({
        id: workspaceId,
        name: 'Renamed',
        actorId: fakeUserId,
        at: expect.any(Number),
      }),
    );
  });

  it('gives the editor route a preview runtime to bake through', async () => {
    const { catalog } = renderWithCatalog();

    // The preview scheduler is driven by an OPEN document, so the runtime has
    // to exist on this route and not only on the dashboard that displays what
    // it produced.
    await waitFor(() => expect(catalog.previews.subscribe).toHaveBeenCalled());
  });

  it('keeps the editor open when the catalog cannot be opened at all', async () => {
    renderEditorRoute(async () => {
      throw new Error('IndexedDB unavailable');
    });

    // The document lives in its own database, so a catalog failure degrades the
    // name to a labelled, inert one instead of replacing the route.
    expect(await screen.findByText('Name unavailable')).toBeTruthy();
    expect(
      screen.getByRole('banner', { name: 'Editor titlebar' }),
    ).toBeTruthy();
    // Nothing offers a rename that could not be honored.
    expect(screen.queryByRole('button', { name: /rename/i })).toBeNull();
    expect(screen.queryByText('IndexedDB unavailable')).toBeNull();
  });
});
