import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { WorkspaceId, WorkspaceSummary } from '@repo/workspace';
import { OtherFiles } from '@/features/editor/templates/primary/projects-sidebar/OtherFiles';
import { WorkspaceCatalogContext } from '@/features/workspace-catalog';
import {
  createFakeWorkspaceCatalog,
  fakeUserId,
} from '../../../../features/workspace-catalog/_fakeCatalog';

vi.mock('@/features/workspace-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/workspace-catalog')>()),
  useCatalogNavigation: () => ({ navigate: () => {} }),
}));

afterEach(cleanup);

const file: WorkspaceSummary = {
  id: 'file' as WorkspaceId,
  name: 'Orbit',
  location: { kind: 'draft', userId: fakeUserId },
  sortKey: 'a',
  thumbnail: null,
  createdBy: fakeUserId,
  updatedBy: fakeUserId,
  createdAt: 1,
  updatedAt: 1,
  trashedAt: null,
  lastOpenedAt: 2,
};

it('shows a new name as the field closes, and the old one again if it fails', async () => {
  const { catalog } = createFakeWorkspaceCatalog();
  vi.mocked(catalog.listWorkspaces).mockResolvedValue([file]);
  let fail!: (error: Error) => void;
  vi.mocked(catalog.renameWorkspace).mockImplementationOnce(
    () => new Promise((_, reject) => (fail = reject)),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <WorkspaceCatalogContext
        value={{
          status: 'ready',
          value: {
            catalog,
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
        <OtherFiles openId={null} />
      </WorkspaceCatalogContext>
    </QueryClientProvider>,
  );
  fireEvent.doubleClick(await screen.findByRole('button', { name: 'Orbit' }));
  const field = screen.getByRole('textbox', { name: 'File name' });
  fireEvent.change(field, { target: { value: 'Comet' } });
  fireEvent.blur(field);
  // Read at once: waiting would hide a moment of the old name.
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Orbit' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Comet' })).toBeTruthy();

  await waitFor(() => expect(catalog.renameWorkspace).toHaveBeenCalled());
  fail(new Error('disk'));
  expect(await screen.findByRole('button', { name: 'Orbit' })).toBeTruthy();
});
