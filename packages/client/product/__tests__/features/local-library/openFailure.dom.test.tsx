import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { LocalWorkspaceRuntime } from '@/features/workspace-runtime/LocalWorkspaceRuntime';
import { createWorkspaceDocumentService } from '@/features/workspace-runtime/workspaceDocumentService';
import { LocalLibraryRecovery } from '@/features/local-library/LocalLibraryRecovery';
import { localLibraryFixture } from '../workspace-runtime/_library';

const { navigate, listCopies, restoreCopy, route } = vi.hoisted(() => ({
  navigate: vi.fn(),
  listCopies: vi.fn(async () => [
    { copyId: 'copy', createdAtMs: 1740000000000 },
  ]),
  restoreCopy: vi.fn(),
  route: { screen: 'editor' } as { screen: string; libraryId?: string },
}));
vi.mock('@/navigation/RouterProvider', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/navigation/RouterProvider')>()),
  useOptionalNavigation: () => ({ navigate, route }),
}));
vi.mock('@/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform')>()),
  getClientHost: () => ({
    localLibrary: { recovery: { listCopies, restoreCopy, reveal: vi.fn() } },
  }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  route.screen = 'editor';
});

function mountFailure(
  failure: 'document' | 'library',
  fail: unknown = new Error('private database path'),
) {
  const lib = localLibraryFixture('lib-id');
  const service = createWorkspaceDocumentService({ localLibrary: lib.host });
  if (failure === 'library')
    vi.mocked(lib.host.open).mockRejectedValueOnce(fail);
  else vi.spyOn(lib.journal, 'load').mockRejectedValueOnce(fail);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LocalWorkspaceRuntime reference={lib.ref} service={service}>
        <p>Editor ready</p>
      </LocalWorkspaceRuntime>
    </QueryClientProvider>,
  );
  return { service, lib };
}

it('returns from a failed file to its own library without reading recovery copies', async () => {
  const { lib } = mountFailure('document');
  fireEvent.click(await screen.findByRole('button', { name: 'Go back' }));
  expect(screen.getAllByRole('button')).toHaveLength(2);
  expect(navigate).toHaveBeenCalledWith({
    screen: 'dashboard',
    libraryId: 'lib-id',
  });
  expect(lib.host.open).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/private database path/)).toBeNull();
  expect(listCopies).not.toHaveBeenCalled();
});
it('retries the same failed file and opens it without restoring anything', async () => {
  const { lib, service } = mountFailure('document');
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  await screen.findByText('Editor ready');
  expect(lib.host.open).toHaveBeenCalledTimes(2);
  expect(navigate).not.toHaveBeenCalled();
  expect(restoreCopy).not.toHaveBeenCalled();
  cleanup();
  await service.flush();
});
it('keeps recovery opt-in when opening the library itself fails', async () => {
  mountFailure('library');
  const more = await screen.findByText('Recovery options');
  expect(listCopies).not.toHaveBeenCalled();
  expect(screen.queryByRole('radio')).toBeNull();
  fireEvent.click(more);
  await screen.findByRole('radio');
  expect(listCopies).toHaveBeenCalledWith('test-user', 'lib-id');
  expect(restoreCopy).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
  expect(screen.queryByRole('radio')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
  expect(navigate).toHaveBeenCalledWith({ screen: 'dashboard' });
});
it('offers recovery and retry instead of navigating back to a broken home', () => {
  route.screen = 'dashboard';
  const retry = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LocalLibraryRecovery
        origin={{ kind: 'local', libraryId: 'lib-id', accountId: 'test-user' }}
        retry={retry}
      />
    </QueryClientProvider>,
  );
  expect(screen.queryByRole('button', { name: 'Go back' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Recovery options' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(retry).toHaveBeenCalledTimes(1);
  expect(listCopies).not.toHaveBeenCalled();
});

it('reuses the restore attempt after returning from options and only navigates to the restored library', async () => {
  const close = vi.fn(async () => {});
  restoreCopy
    .mockRejectedValueOnce(new Error('interrupted'))
    .mockResolvedValueOnce({ libraryId: 'restored', close });
  mountFailure('library');
  async function restore() {
    fireEvent.click(await screen.findByText('Recovery options'));
    fireEvent.click(await screen.findByRole('radio'));
    fireEvent.click(
      screen.getByRole('button', { name: 'Open selected recovery copy' }),
    );
  }
  await restore();
  await screen.findByText(/The copy could not be opened/);
  expect(navigate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
  await restore();
  await waitFor(() =>
    expect(navigate).toHaveBeenCalledWith({
      screen: 'dashboard',
      libraryId: 'restored',
    }),
  );
  expect(restoreCopy).toHaveBeenCalledTimes(2);
  expect(restoreCopy.mock.calls[0]).toEqual([
    'test-user',
    'lib-id',
    'copy',
    expect.any(String),
  ]);
  expect(restoreCopy.mock.calls[1]).toEqual(restoreCopy.mock.calls[0]);
  expect(close).toHaveBeenCalledTimes(1);
});

it('keeps recovery available when a journal read reports library corruption', async () => {
  mountFailure(
    'document',
    new Error('read failed', { cause: { code: 'LIBRARY_CORRUPT' } }),
  );
  await screen.findByText("This local library couldn't be opened");
  expect(listCopies).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Recovery options'));
  await screen.findByRole('radio');
  expect(restoreCopy).not.toHaveBeenCalled();
});
