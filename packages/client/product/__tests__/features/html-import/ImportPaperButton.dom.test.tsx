import { ORPCError } from '@orpc/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from '@repo/ui-kit/feedback/Toaster';
import { clearAllToasts } from '@repo/ui-kit/feedback/notify';
import { ImportPaperButton } from '@/features/html-import/ui/ImportPaperButton';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
} from '../workspace-catalog/_fakeCatalog';

const mocks = vi.hoisted(() => ({
  catalog: null as unknown,
  startFile: vi.fn(),
  connect: vi.fn(),
  api: {
    status: vi.fn(),
    paper: { files: vi.fn() },
  },
}));
vi.mock('@/shared/api/client', () => ({
  apiClient: { designConnections: mocks.api },
}));
vi.mock('@/features/auth/sessionCarrier', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/auth/sessionCarrier')>()),
  hostSessionCarrier: () => ({ kind: 'cookie' }),
}));
vi.mock('@/features/design-connections/connectDesignTool', () => ({
  connectDesignTool: mocks.connect,
}));
vi.mock('@/features/html-import/paper/importPaperFile', () => ({
  importPaperFile: mocks.startFile,
}));
vi.mock('@/navigation/RouterProvider', () => ({
  useNavigation: () => ({ captureNavigation: () => () => {} }),
}));
vi.mock('@/features/workspace-runtime/WorkspaceRuntimeProvider', async () => {
  const { fakeDocuments } = await import('../import-jobs/_fakeDocuments');
  return { useOptionalWorkspaceDocumentService: () => fakeDocuments };
});
vi.mock('@/features/workspace-catalog', async (importOriginal) => {
  const { fakeDocuments } = await import('../import-jobs/_fakeDocuments');
  return {
    ...(await importOriginal<typeof import('@/features/workspace-catalog')>()),
    useWorkspaceCatalog: () => ({
      catalog: mocks.catalog,
      identity: { userId: 'ada' },
      hosted: null,
      mutationOptions: { networkMode: 'always', retry: false },
    }),
    workspaceReferenceForCatalog: (_context: unknown, workspaceId: string) =>
      fakeDocuments.reference(workspaceId),
  };
});
const paperIs = (paper: { available: boolean; connected: boolean }) =>
  mocks.api.status.mockResolvedValue({
    figma: { available: false, connected: false },
    paper,
  });

beforeEach(() => {
  mocks.startFile.mockReset();
  mocks.connect.mockReset();
  paperIs({ available: true, connected: true });
  mocks.api.paper.files.mockReset().mockResolvedValue({
    files: [
      { id: 'f1', name: 'Landing page', folder: 'Web', updatedAt: null },
      { id: 'f2', name: 'Mobile app', folder: null, updatedAt: null },
    ],
    more: false,
  });
  mocks.catalog = createFakeWorkspaceCatalog().catalog;
});
afterEach(() => {
  vi.restoreAllMocks();
  clearAllToasts();
  cleanup();
});

function renderButton() {
  const onImported = vi.fn();
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <Toaster />
      <div data-testid='menu'>
        <ImportPaperButton
          onImported={onImported}
          location={{
            kind: 'project',
            teamId: fakeTeamId,
            projectId: fakeProjectId,
          }}
        />
      </div>
    </QueryClientProvider>,
  );
  return { ...view, onImported, user: userEvent.setup() };
}

const importRow = () => screen.findByRole('button', { name: 'Import Paper' });
const file = (name: RegExp) => screen.findByRole('checkbox', { name });
const made = async ({ file: id }: { file: string }) => ({
  workspaceId: `made-${id}`,
  warnings: [],
  dispose: () => {},
});

it('opens Paper at once, and the files when it lets Crystal in', async () => {
  paperIs({ available: true, connected: false });
  let letIn!: () => void;
  mocks.connect.mockImplementation(
    () =>
      new Promise((resolve) => {
        letIn = () => {
          paperIs({ available: true, connected: true });
          resolve('connected');
        };
      }),
  );
  const { user } = renderButton();
  await waitFor(() => expect(mocks.api.status).toHaveBeenCalled());
  await user.click(await importRow());
  await waitFor(() => expect(mocks.connect).toHaveBeenCalledOnce());
  expect(screen.queryByRole('dialog')).toBeNull();
  letIn();
  await file(/Landing page/);
});

it('stays quiet when the user gives up, and opens Paper again', async () => {
  paperIs({ available: true, connected: false });
  const signals: AbortSignal[] = [];
  mocks.connect.mockImplementation(
    (_tool: string, { signal }: { signal: AbortSignal }) => {
      signals.push(signal);
      return new Promise((resolve) =>
        signal.addEventListener('abort', () => resolve('given-up')),
      );
    },
  );
  const { user } = renderButton();
  await waitFor(() => expect(mocks.api.status).toHaveBeenCalled());
  await user.click(await importRow());
  await user.click(await importRow());
  await waitFor(() => expect(signals).toHaveLength(2));
  expect(signals.map(({ aborted }) => aborted)).toEqual([true, false]);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('says so when Paper could not be opened', async () => {
  paperIs({ available: true, connected: false });
  mocks.connect.mockResolvedValue('blocked');
  const { user } = renderButton();
  await waitFor(() => expect(mocks.api.status).toHaveBeenCalled());
  await user.click(await importRow());
  await screen.findByText(/browser blocked the Paper window/);
  await user.click(screen.getByRole('button', { name: 'Open Paper' }));
  await waitFor(() => expect(mocks.connect).toHaveBeenCalledTimes(2));
});

it('is not offered where the server cannot connect Paper', async () => {
  paperIs({ available: false, connected: false });
  renderButton();
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: 'Import Paper' })).toBeNull(),
  );
});

it('shows the files of the account changed to, with nothing chosen', async () => {
  const { user } = renderButton();
  await user.click(await importRow());
  await user.click(await file(/Landing page/));
  mocks.connect.mockImplementation(async () => {
    mocks.api.paper.files.mockResolvedValue({
      files: [{ id: 'g1', name: 'Other team', folder: null, updatedAt: null }],
      more: false,
    });
    return 'connected';
  });
  await user.click(screen.getByRole('button', { name: 'Change account' }));
  await file(/Other team/);
  expect(screen.queryByRole('checkbox', { name: /Landing page/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'Import' })).toHaveProperty(
    'disabled',
    true,
  );
});

it('asks to sign in again when the connection ended in Paper', async () => {
  mocks.api.paper.files.mockRejectedValue(
    new ORPCError('DESIGN_TOOL_NOT_CONNECTED'),
  );
  const { user } = renderButton();
  await user.click(await importRow());
  await screen.findByRole('button', { name: 'Open Paper' });
  expect(screen.queryByLabelText('Search files')).toBeNull();
});

it('opens the only file imported', async () => {
  mocks.startFile.mockImplementation(made);
  const { user, onImported } = renderButton();
  await user.click(await importRow());
  await user.click(await file(/Mobile app/));
  await user.click(screen.getByRole('button', { name: 'Import' }));
  await waitFor(() => expect(onImported.mock.calls).toEqual([['made-f2']]));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it.each([
  ['every one', null, ['made-f1', 'made-f2']],
  ['those it could make', 'f1', ['made-f2']],
])(
  'puts several files in Recents, %s, opening none',
  async (_, lost, files) => {
    mocks.startFile.mockImplementation(async (choice: { file: string }) => {
      if (choice.file === lost) throw new Error('offline');
      return made(choice);
    });
    const { user, onImported } = renderButton();
    await user.click(await importRow());
    await user.click(await file(/Select all/));
    await user.click(screen.getByRole('button', { name: 'Import 2 files' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const { recordVisit } = mocks.catalog as {
      recordVisit: { mock: { calls: [string, string, number][] } };
    };
    const visits = [...recordVisit.mock.calls].sort((a, b) => b[2] - a[2]);
    expect(visits.map(([id]) => id)).toEqual(files);
    expect(onImported).not.toHaveBeenCalled();
  },
);

it('selects all of what the search shows, and keeps what was chosen', async () => {
  mocks.startFile.mockImplementation(made);
  const { user } = renderButton();
  await user.click(await importRow());
  await user.click(await file(/Landing page/));
  expect(await file(/Select all/)).toHaveProperty('indeterminate', true);
  const search = screen.getByLabelText('Search files');
  await user.type(search, 'mobile');
  expect(screen.queryByRole('checkbox', { name: /Landing page/ })).toBeNull();
  await user.click(await file(/Select all/));
  screen.getByText('2 selected');
  await user.click(await file(/Select all/));
  await user.clear(search);
  expect(await file(/Landing page/)).toHaveProperty('checked', true);
  expect(await file(/Mobile app/)).toHaveProperty('checked', false);
});

it('says when the list cannot be read for the limit, asking once', async () => {
  mocks.api.paper.files.mockRejectedValue(
    new ORPCError('DESIGN_TOOL_LIMIT_REACHED'),
  );
  const { user } = renderButton();
  await user.click(await importRow());
  await screen.findByText(/usage limit is used up/);
  expect(mocks.api.paper.files).toHaveBeenCalledTimes(1);
});
