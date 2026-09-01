import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { onlineManager, QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  Workspace,
  WorkspaceCatalog,
  WorkspaceId,
  WorkspaceLocation,
} from '@repo/workspace';
import { ProductApp } from '@/ProductApp';
import { testProductRuntimeServices } from '../../auth/_testProductRuntime';
import { createLocalProductServices } from '@/createLocalProductServices';
import {
  createFakeWorkspaceCatalog,
  fakeTeamId,
  fakeUserId,
} from '../../workspace-catalog/_fakeCatalog';

const mocks = vi.hoisted(() => ({
  importFigFile: vi.fn(),
  importWebPage: vi.fn(),
  queryClients: [] as QueryClient[],
}));

vi.mock('@/features/figma-import/importFigFile', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@/features/figma-import/importFigFile')
    >();
  return { ...actual, importFigFile: mocks.importFigFile };
});

vi.mock('@/features/web-import/core/importWebPage', () => ({
  importWebPage: mocks.importWebPage,
}));

vi.mock('@/shared/api/queryClient', async () => {
  const { QueryClient } = await import('@tanstack/react-query');
  return {
    createQueryClient: () => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: 3, retryDelay: 0 },
        },
      });
      mocks.queryClients.push(queryClient);
      return queryClient;
    },
  };
});

const editorScreen = vi.hoisted(() =>
  vi.fn(({ workspaceId }: { workspaceId: string }) => (
    <h1>{`Editor ${workspaceId}`}</h1>
  )),
);

vi.mock('@/features/editor/templates/primary', () => ({
  PrimaryLayout: editorScreen,
}));

const draftLocation: WorkspaceLocation = {
  kind: 'draft',
  teamId: fakeTeamId,
  ownerId: fakeUserId,
};

function workspace(id: string, location: WorkspaceLocation): Workspace {
  return {
    id: id as WorkspaceId,
    name: 'Untitled',
    location,
    sortKey: id,
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 10,
    updatedAt: 10,
    trashedAt: null,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((nextResolve) => {
    resolve = nextResolve;
  });
  return { promise, resolve };
}

function goOffline() {
  onlineManager.setOnline(false);
  Object.defineProperty(navigator, 'onLine', {
    configurable: true,
    value: false,
  });
}

function renderDrafts(catalog: WorkspaceCatalog) {
  window.history.replaceState(null, '', '/drafts');
  const localServices = createLocalProductServices();
  return render(
    <ProductApp
      composition={{
        screens: { editor: editorScreen },
        services: {
          ...testProductRuntimeServices,
          workspaceCatalog: {
            ...localServices.workspaceCatalog,
            createWorkspaceCatalog: async () => catalog,
          },
          workspacePreview: localServices.workspacePreview,
        },
      }}
    />,
  );
}

async function uploadFig(container: HTMLElement, name = 'Landing.fig') {
  const input = container.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error('Drafts did not render its .fig file input');
  await userEvent.upload(input, new File([], name));
}

beforeEach(() => {
  vi.clearAllMocks();
  onlineManager.setOnline(true);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  for (const queryClient of mocks.queryClients) queryClient.clear();
  mocks.queryClients.length = 0;
  onlineManager.setOnline(true);
  Object.defineProperty(navigator, 'onLine', {
    configurable: true,
    value: true,
  });
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

describe('Draft collection actions', () => {
  it('runs Draft creation immediately while offline', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.createWorkspace = vi.fn(async (input) =>
      workspace('offline-create-id', input.location),
    );
    renderDrafts(fake.catalog);
    const createWorkspace = await screen.findByRole('button', {
      name: 'Create Workspace',
    });
    goOffline();

    await user.click(createWorkspace);

    await waitFor(() =>
      expect(fake.catalog.createWorkspace).toHaveBeenCalledOnce(),
    );
    expect(
      await screen.findByRole('heading', { name: 'Editor offline-create-id' }),
    ).toBeTruthy();
  });

  it('runs .fig import immediately while offline', async () => {
    const fake = createFakeWorkspaceCatalog();
    mocks.importFigFile.mockResolvedValue({
      workspaceId: 'offline-fig-id',
      warnings: [],
      dispose: vi.fn(),
    });
    const view = renderDrafts(fake.catalog);
    await screen.findByRole('button', { name: 'Import .fig' });
    goOffline();

    await uploadFig(view.container, 'Offline.fig');

    await waitFor(() => expect(mocks.importFigFile).toHaveBeenCalledOnce());
    expect(
      await screen.findByRole('heading', { name: 'Editor offline-fig-id' }),
    ).toBeTruthy();
  });

  it('runs web capture while offline and settles to a dismissible visible error', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    mocks.importWebPage.mockRejectedValue(new Error('capture unavailable'));
    renderDrafts(fake.catalog);
    const importFromWeb = await screen.findByRole('button', {
      name: 'Import from web',
    });
    goOffline();

    await user.click(importFromWeb);
    await user.type(
      screen.getByRole('textbox', { name: 'Website URL' }),
      'crystal.dev',
    );
    await user.click(screen.getByRole('button', { name: 'Import' }));

    await waitFor(() => expect(mocks.importWebPage).toHaveBeenCalledOnce());
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Import failed. Please try again.',
    );
    expect(
      (screen.getByRole('button', { name: 'Close' }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    expect(
      (screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it('creates Untitled at the explicit Draft location and navigates with the catalog canonical ID', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.createWorkspace = vi.fn(async (input) =>
      workspace('catalog-canonical-id', input.location),
    );
    renderDrafts(fake.catalog);

    await user.click(
      await screen.findByRole('button', { name: 'Create Workspace' }),
    );

    await waitFor(() =>
      expect(fake.catalog.createWorkspace).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Untitled',
          location: draftLocation,
          actorId: fakeUserId,
        }),
      ),
    );
    expect(
      await screen.findByRole('heading', {
        name: 'Editor catalog-canonical-id',
      }),
    ).toBeTruthy();
  });

  it('keeps a failed create visible and does not navigate', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    fake.catalog.createWorkspace = vi.fn(async () => {
      throw new Error('disk full');
    });
    renderDrafts(fake.catalog);

    await user.click(
      await screen.findByRole('button', { name: 'Create Workspace' }),
    );

    expect((await screen.findByRole('alert')).textContent).toContain(
      "Couldn't create workspace",
    );
    expect(fake.catalog.createWorkspace).toHaveBeenCalledOnce();
    expect(editorScreen).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/drafts');
    expect(
      screen.getByRole('button', { name: 'Create Workspace' }),
    ).toBeTruthy();
  });

  it('does not retry a failed .fig import', async () => {
    const fake = createFakeWorkspaceCatalog();
    mocks.importFigFile.mockRejectedValue(new Error('invalid fig'));
    const view = renderDrafts(fake.catalog);

    await screen.findByRole('button', { name: 'Import .fig' });
    await uploadFig(view.container, 'Broken.fig');

    expect((await screen.findByRole('alert')).textContent).toContain(
      'invalid fig',
    );
    expect(mocks.importFigFile).toHaveBeenCalledOnce();
  });

  it('passes the exact Draft location to .fig import and opens a clean import', async () => {
    const fake = createFakeWorkspaceCatalog();
    const dispose = vi.fn();
    mocks.importFigFile.mockResolvedValue({
      workspaceId: 'fig-canonical-id',
      warnings: [],
      dispose,
    });
    const view = renderDrafts(fake.catalog);

    await screen.findByRole('button', { name: 'Import .fig' });
    await uploadFig(view.container);

    await waitFor(() =>
      expect(mocks.importFigFile).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Landing.fig' }),
        {
          catalog: fake.catalog,
          location: draftLocation,
        },
      ),
    );
    expect(
      await screen.findByRole('heading', { name: 'Editor fig-canonical-id' }),
    ).toBeTruthy();
    expect(dispose).not.toHaveBeenCalled();
  });

  it('preserves .fig warning acknowledgement and disposes an abandoned handoff once', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    const dispose = vi.fn();
    mocks.importFigFile.mockResolvedValue({
      workspaceId: 'warning-id',
      warnings: [
        {
          feature: 'Blend mode',
          reason: 'Unsupported blend mode was replaced.',
        },
      ],
      dispose,
    });
    const view = renderDrafts(fake.catalog);

    await screen.findByRole('button', { name: 'Import .fig' });
    await uploadFig(view.container, 'Warning.fig');

    expect((await screen.findByRole('status')).textContent).toContain(
      'Unsupported blend mode was replaced.',
    );
    expect(editorScreen).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(dispose).toHaveBeenCalledOnce();
    view.unmount();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('passes the same Draft location to web import and navigates after warning acknowledgement', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    const dispose = vi.fn();
    mocks.importWebPage.mockResolvedValue({
      workspaceId: 'web-canonical-id',
      warnings: ['A fixed element was flattened.'],
      dispose,
    });
    renderDrafts(fake.catalog);

    await user.click(
      await screen.findByRole('button', { name: 'Import from web' }),
    );
    await user.type(
      screen.getByRole('textbox', { name: 'Website URL' }),
      'crystal.dev',
    );
    await user.click(screen.getByRole('button', { name: 'Import' }));

    await waitFor(() =>
      expect(mocks.importWebPage).toHaveBeenCalledWith('crystal.dev', {
        catalog: fake.catalog,
        location: draftLocation,
      }),
    );
    expect((await screen.findByRole('status')).textContent).toContain(
      'A fixed element was flattened.',
    );
    expect(editorScreen).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Open workspace' }));
    expect(
      await screen.findByRole('heading', { name: 'Editor web-canonical-id' }),
    ).toBeTruthy();
    expect(dispose).not.toHaveBeenCalled();
  });

  it('disposes a pending web-import handoff once when Drafts unmounts', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    const dispose = vi.fn();
    mocks.importWebPage.mockResolvedValue({
      workspaceId: 'abandoned-web-id',
      warnings: ['A fixed element was flattened.'],
      dispose,
    });
    const view = renderDrafts(fake.catalog);

    await user.click(
      await screen.findByRole('button', { name: 'Import from web' }),
    );
    await user.type(
      screen.getByRole('textbox', { name: 'Website URL' }),
      'crystal.dev',
    );
    await user.click(screen.getByRole('button', { name: 'Import' }));
    expect(await screen.findByRole('status')).toBeTruthy();

    view.unmount();

    expect(dispose).toHaveBeenCalledOnce();
  });

  it('disposes a web-import result that resolves after Drafts unmounts without navigating', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    const dispose = vi.fn();
    const importResult = deferred<{
      workspaceId: string;
      warnings: string[];
      dispose: () => void;
    }>();
    mocks.importWebPage.mockReturnValue(importResult.promise);
    const view = renderDrafts(fake.catalog);

    await user.click(
      await screen.findByRole('button', { name: 'Import from web' }),
    );
    await user.type(
      screen.getByRole('textbox', { name: 'Website URL' }),
      'crystal.dev',
    );
    await user.click(screen.getByRole('button', { name: 'Import' }));
    await waitFor(() => expect(mocks.importWebPage).toHaveBeenCalledOnce());

    view.unmount();
    importResult.resolve({
      workspaceId: 'deferred-web-id',
      warnings: ['A fixed element was flattened.'],
      dispose,
    });

    await waitFor(() => expect(dispose).toHaveBeenCalledOnce());
    expect(editorScreen).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('disposes a dismissed web-import handoff once and does not dispose it again on unmount', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    const dispose = vi.fn();
    mocks.importWebPage.mockResolvedValue({
      workspaceId: 'dismissed-web-id',
      warnings: ['A fixed element was flattened.'],
      dispose,
    });
    const view = renderDrafts(fake.catalog);

    await user.click(
      await screen.findByRole('button', { name: 'Import from web' }),
    );
    await user.type(
      screen.getByRole('textbox', { name: 'Website URL' }),
      'crystal.dev',
    );
    await user.click(screen.getByRole('button', { name: 'Import' }));
    expect(await screen.findByRole('status')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(dispose).toHaveBeenCalledOnce();

    view.unmount();
    expect(dispose).toHaveBeenCalledOnce();
    expect(editorScreen).not.toHaveBeenCalled();
  });

  it('disposes a stale concurrent web-import result without replacing the latest handoff', async () => {
    const user = userEvent.setup();
    const fake = createFakeWorkspaceCatalog();
    const firstDispose = vi.fn();
    const secondDispose = vi.fn();
    const firstImport = deferred<{
      workspaceId: string;
      warnings: string[];
      dispose: () => void;
    }>();
    const secondImport = deferred<{
      workspaceId: string;
      warnings: string[];
      dispose: () => void;
    }>();
    mocks.importWebPage
      .mockReturnValueOnce(firstImport.promise)
      .mockReturnValueOnce(secondImport.promise);
    const view = renderDrafts(fake.catalog);

    await user.click(
      await screen.findByRole('button', { name: 'Import from web' }),
    );
    const input = screen.getByRole('textbox', { name: 'Website URL' });
    await user.type(input, 'crystal.dev');
    act(() => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      );
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      );
    });
    await waitFor(() => expect(mocks.importWebPage).toHaveBeenCalledTimes(2));

    secondImport.resolve({
      workspaceId: 'latest-web-id',
      warnings: ['Latest import warning.'],
      dispose: secondDispose,
    });
    expect((await screen.findByRole('status')).textContent).toContain(
      'Latest import warning.',
    );

    firstImport.resolve({
      workspaceId: 'stale-web-id',
      warnings: ['Stale import warning.'],
      dispose: firstDispose,
    });
    await waitFor(() => expect(firstDispose).toHaveBeenCalledOnce());
    expect(screen.getByRole('status').textContent).not.toContain(
      'Stale import warning.',
    );

    view.unmount();
    expect(firstDispose).toHaveBeenCalledOnce();
    expect(secondDispose).toHaveBeenCalledOnce();
    expect(editorScreen).not.toHaveBeenCalled();
  });
});
