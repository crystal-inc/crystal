import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  clearAllToasts,
  getToastsSnapshot,
} from '@repo/ui-kit/feedback/notify';
import { createLocalWorkspaceCatalog, WorkspaceDoc } from '@repo/workspace';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import { createProductSessionLifecycle } from '@/features/auth/productSessionLifecycle';
import { LocalRecoveryImport } from '@/features/local-library/LocalRecoveryImport';
import { createLocalDocumentRecovery } from '@/features/local-library/localDocumentRecovery';
import { WorkspaceCatalogContext } from '@/features/workspace-catalog';
import { RouterProvider } from '@/navigation/RouterProvider';
import * as platform from '@/platform';
import { signedInProductAuth } from '../auth/_testProductRuntime';
import { localLibraryFixture } from '../workspace-runtime/_library';
import { installLegacyImageOverride } from './_legacyImageRecovery';

afterEach(() => {
  cleanup();
  clearAllToasts();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

it('warns once after a failed recovery import is retried and the copy opens', async () => {
  const lib = localLibraryFixture();
  const catalog = await createLocalWorkspaceCatalog({
    storage: lib.storage,
    values: lib.values,
    origin: lib.ref.origin,
    seedWorkspace: false,
  });
  const source = await WorkspaceDoc.createEphemeral({
    workspaceId: lib.ref.workspaceId,
    imageStore: null,
  });
  try {
    const { image } = await installLegacyImageOverride(source);
    const { bytes } = await createLocalDocumentRecovery(source, lib.ref);
    const file = new File([Uint8Array.from(bytes)], 'Legacy.crystal-recovery');
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => bytes.slice().buffer,
    });
    const host = platform.getClientHost();
    vi.spyOn(platform, 'getClientHost').mockReturnValue({
      ...host,
      localLibrary: lib.host,
      files: {
        ...host.files,
        pickFiles: async () => ({
          status: 'selected',
          files: [{ name: file.name, toFile: async () => file }],
        }),
      },
    });
    const transitions = createProductSessionLifecycle(async () => {});
    render(
      <RouterProvider>
        <AuthServicesProvider
          session={signedInProductAuth().session}
          transitions={transitions}
        >
          <WorkspaceCatalogContext
            value={{
              status: 'ready',
              value: {
                catalog,
                origin: lib.ref.origin,
                identity: await catalog.getLocalIdentity(),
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
            <LocalRecoveryImport />
          </WorkspaceCatalogContext>
        </AuthServicesProvider>
      </RouterProvider>,
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Import recovery copy' }),
    );
    const confirm = await screen.findByRole('button', {
      name: 'Import selected recovery copy',
    });
    expect(getToastsSnapshot()).toEqual([]);
    vi.spyOn(lib.storage, 'reserve').mockRejectedValueOnce(
      Error('Disk unavailable'),
    );
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(transitions.getSnapshot().error?.message).toBe('Disk unavailable'),
    );
    expect(getToastsSnapshot()).toEqual([]);
    await act(() => transitions.drain());
    await waitFor(
      () => expect(window.location.pathname).toContain('/workspaces/'),
      { timeout: 5000 },
    );
    expect(getToastsSnapshot()).toEqual([
      expect.objectContaining({
        severity: 'warning',
        message: expect.stringContaining(image),
      }),
    ]);
  } finally {
    await source.destroy();
    await catalog.destroy();
  }
});
