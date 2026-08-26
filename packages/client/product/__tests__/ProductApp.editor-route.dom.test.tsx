import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceCatalog, WorkspaceSummary } from '@repo/workspace';
import { ProductApp } from '@/ProductApp';
import { createLocalProductServices } from '@/createLocalProductServices';
import {
  DEFAULT_CANVAS_PREFERENCES,
  useCanvasPreferencesStore,
} from '@/features/editor/core/stores/canvasPreferences';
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
  useCanvasPreferencesStore.setState({
    background: DEFAULT_CANVAS_PREFERENCES.background,
  });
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

  it('presents the workspace as a lightweight canvas identity', async () => {
    useCanvasPreferencesStore.setState({
      background: { pattern: 'plain', color: '#d9e2ee' },
    });
    renderWithCatalog();

    const name = await screen.findByText('Landing page');
    const pill = name.parentElement;
    const cluster = pill?.parentElement;

    expect(cluster?.style.marginLeft).toBe('112px');
    expect(pill?.classList.contains('h-[28px]')).toBe(true);
    expect(pill?.classList.contains('min-w-[112px]')).toBe(false);
    expect(pill?.classList.contains('rounded-[8px]')).toBe(true);
    expect(pill?.classList.contains('hover:bg-[var(--page-tab-hover-bg)]')).toBe(
      true,
    );
    expect(pill?.style.backgroundColor).toBe('');
    expect(pill?.style.boxShadow).toBe('');
    expect(name.classList.contains('rounded-[8px]')).toBe(true);
    expect(name.classList.contains('w-full')).toBe(false);
    expect(name.classList.contains('justify-center')).toBe(false);
    expect(name.classList.contains('text-foreground')).toBe(true);
    expect(name.classList.contains('text-[#5f5f5f]')).toBe(false);
    expect(name.classList.contains('font-[375]')).toBe(true);
    expect(name.classList.contains('text-label')).toBe(true);
    const folder = pill?.querySelector('svg');
    expect(folder).not.toBeNull();
    expect(pill?.firstElementChild).toBe(folder);
    expect(folder?.getAttribute('aria-hidden')).toBe('true');
    expect(folder?.getAttribute('width')).toBe('14');
    expect(folder?.classList.contains('text-foreground')).toBe(true);
    const colorSwatch = pill?.lastElementChild as HTMLElement | undefined;
    expect(colorSwatch?.tagName).toBe('SPAN');
    expect(colorSwatch?.getAttribute('aria-hidden')).toBe('true');
    expect(colorSwatch?.classList.contains('h-1.5')).toBe(true);
    expect(colorSwatch?.style.backgroundColor).toBe('rgb(217, 226, 238)');
  });

  it('places the workspace pill after the back control', async () => {
    renderWithCatalog();

    const back = await screen.findByRole('button', {
      name: 'Back to dashboard',
    });
    const cluster = back.parentElement;
    const pill = back.nextElementSibling;

    expect(cluster?.style.marginLeft).toBe('112px');
    expect(cluster?.firstElementChild).toBe(back);
    expect(back.querySelector('path')?.getAttribute('d')).toBe(
      'M15 6L9 12L15 18',
    );
    expect(pill?.classList.contains('ml-2')).toBe(true);
    expect(pill?.querySelector('[role="button"]')).toBeTruthy();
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
    expect(field.parentElement?.classList.contains('h-[28px]')).toBe(true);
    expect(field.parentElement?.classList.contains('rounded-[8px]')).toBe(
      true,
    );
    expect(field.classList.contains('min-w-[72px]')).toBe(true);
    expect(field.classList.contains('rounded-[8px]')).toBe(true);
    expect(field.classList.contains('text-center')).toBe(false);
    expect(field.classList.contains('h-full')).toBe(true);
    expect(field.classList.contains('text-label')).toBe(true);
    expect(field.classList.contains('text-foreground')).toBe(true);
    expect(field.classList.contains('text-[#5f5f5f]')).toBe(false);
    expect(field.classList.contains('font-[375]')).toBe(true);
    expect(field.classList.contains('bg-transparent')).toBe(true);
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
