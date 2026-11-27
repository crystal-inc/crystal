import { RouterProvider } from '@/navigation/RouterProvider';
import { WorkspaceDocumentsProvider } from '@/features/workspace-runtime/WorkspaceRuntimeProvider';
import { fakeDocuments } from '../../import-jobs/_fakeDocuments';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { sampleTree } from '@repo/workspace/web-import/testing';
import { ProductAccessProvider } from '@/features/product-access/ProductAccessProvider';
import { DashboardImportMenu } from '@/features/workspace-dashboard/dashboard/components/BarImportMenu';
import { WorkspaceCatalogContext } from '@/features/workspace-catalog';
import * as platform from '@/platform';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
  fakeUserId,
} from '../../workspace-catalog/_fakeCatalog';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

it('imports a page into a Free account’s local library and opens it there, not behind full access', async () => {
  const capturePage = vi.fn(async () => ({
    ok: true as const,
    layerTree: sampleTree,
    warnings: [],
  }));
  const host = platform.getClientHost();
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    ...host,
    browser: { ...host.browser, capturePage } as never,
  });
  const fake = createFakeWorkspaceCatalog();
  render(
    <ProductAccessProvider
      value={{
        kind: 'online',
        access: {
          schemaVersion: 1,
          userId: fakeUserId,
          edition: 'free',
          revision: '1',
        },
      }}
    >
      <RouterProvider>
        <QueryClientProvider
          client={
            new QueryClient({ defaultOptions: { mutations: { retry: false } } })
          }
        >
          <WorkspaceCatalogContext
            value={{
              status: 'ready',
              value: {
                catalog: fake.catalog,
                origin: {
                  kind: 'local',
                  accountId: fakeUserId,
                  libraryId: 'library-1',
                },
                identity: { userId: fakeUserId },
                queryOptions: {
                  networkMode: 'always',
                  staleTime: Infinity,
                  refetchOnWindowFocus: false,
                  retry: false,
                },
                mutationOptions: { networkMode: 'always', retry: false },
              },
            }}
          >
            <WorkspaceDocumentsProvider service={fakeDocuments}>
              <DashboardImportMenu
                target={{
                  location: {
                    kind: 'project',
                    teamId: fakeTeamId,
                    projectId: fakeProjectId,
                  },
                  label: 'Project',
                }}
              />
            </WorkspaceDocumentsProvider>
          </WorkspaceCatalogContext>
        </QueryClientProvider>
      </RouterProvider>
    </ProductAccessProvider>,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Import into Project' }));
  await user.click(screen.getByRole('button', { name: /Import from web/ }));
  await user.type(
    screen.getByRole('textbox', { name: 'Website URL' }),
    'example.com',
  );
  await user.click(screen.getByRole('button', { name: 'Import' }));
  await waitFor(
    () =>
      expect(window.location.pathname).toMatch(
        /^\/local\/libraries\/library-1\/workspaces\//,
      ),
    { timeout: 5000 },
  );
  await waitFor(() => expect(capturePage).toHaveBeenCalled());
});
