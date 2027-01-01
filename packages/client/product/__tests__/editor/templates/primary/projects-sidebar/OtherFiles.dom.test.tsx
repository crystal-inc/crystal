import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { WorkspaceId, WorkspaceSummary } from '@repo/workspace';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { createAgentFileStatuses } from '@/features/agent/application/agentFileStatuses';
import { OtherFiles } from '@/features/editor/templates/primary/projects-sidebar/OtherFiles';
import { WorkspaceCatalogContext } from '@/features/workspace-catalog';
import {
  createFakeWorkspaceCatalog,
  fakeUserId,
} from '../../../../features/workspace-catalog/_fakeCatalog';
import { createFakeAgentSessionService } from '../../../../features/agent/_fakeAgentSessionService';

vi.mock('@/features/workspace-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/workspace-catalog')>()),
  useCatalogNavigation: () => ({ navigate: () => {} }),
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});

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

function renderFiles(
  catalog: ReturnType<typeof createFakeWorkspaceCatalog>['catalog'],
) {
  const statuses = createAgentFileStatuses('person');
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AgentSessionProvider
        service={{
          ...createFakeAgentSessionService().service,
          work: {
            statuses,
            stopFile: async () => {},
            dispose: async () => {},
          },
        }}
      >
        <WorkspaceCatalogContext
          value={{
            status: 'ready',
            value: {
              catalog,
              origin: {
                kind: 'local',
                accountId: 'person',
                libraryId: 'library',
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
          <OtherFiles openId={null} />
        </WorkspaceCatalogContext>
      </AgentSessionProvider>
    </QueryClientProvider>,
  );
  return statuses;
}

it('shows a new name as the field closes, and the old one again if it fails', async () => {
  const { catalog } = createFakeWorkspaceCatalog();
  vi.mocked(catalog.listWorkspaces).mockResolvedValue([file]);
  let fail!: (error: Error) => void;
  vi.mocked(catalog.renameWorkspace).mockImplementationOnce(
    () => new Promise((_, reject) => (fail = reject)),
  );
  renderFiles(catalog);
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

it('says what the agent is up to in a file, and lists such a file however old', async () => {
  const { catalog } = createFakeWorkspaceCatalog();
  vi.mocked(catalog.listWorkspaces).mockResolvedValue(
    Array.from({ length: 10 }, (_, index) => ({
      ...file,
      id: `file-${index}` as WorkspaceId,
      name: `File ${index}`,
      lastOpenedAt: 100 - index,
    })),
  );
  const statuses = renderFiles(catalog);
  // Without the app's styles a name and its status are one word.
  const row = (name: string, status = '') =>
    screen.queryByRole('button', { name: `${name}${status}` });
  await screen.findByRole('button', { name: 'File 0' });
  expect(row('File 9')).toBeNull();
  const at = (documentId: string, libraryId = 'library') => ({
    documentId,
    libraryId,
  });
  act(() => {
    statuses.set(at('file-1'), 'working', true);
    statuses.set(at('file-9'), 'needs-you', true);
    // The same file in a library that is not open.
    statuses.set(at('file-2', 'another'), 'done', false);
  });
  expect(row('File 1', 'Working')).toBeTruthy();
  expect(row('File 9', 'Needs you')).toBeTruthy();
  expect(row('File 2')).toBeTruthy();
  expect(row('File 8')).toBeNull();
  expect(row('Show more')).toBeTruthy();
  act(() => statuses.set(at('file-9'), null, false));
  expect(row('File 9', 'Needs you')).toBeNull();
});
