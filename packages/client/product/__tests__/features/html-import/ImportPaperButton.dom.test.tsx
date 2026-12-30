import { ORPCError } from '@orpc/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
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
  start: vi.fn(),
  catalog: null as unknown,
  host: undefined as unknown,
  startFile: vi.fn(),
  connect: vi.fn(),
  api: {
    status: vi.fn(),
    disconnect: vi.fn(),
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
      hosted: null,
      mutationOptions: { networkMode: 'always', retry: false },
    }),
    workspaceReferenceForCatalog: (_context: unknown, workspaceId: string) =>
      fakeDocuments.reference(workspaceId),
  };
});
vi.mock('@/platform/clientHostRegistry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform/clientHostRegistry')>()),
  getOptionalClientHost: () => mocks.host,
}));
vi.mock('@/features/html-import/core/importHtmlDesign', () => ({
  importHtmlDesign: mocks.start,
}));

const paperIs = (paper: { available: boolean; connected: boolean }) =>
  mocks.api.status.mockResolvedValue({
    figma: { available: false, connected: false },
    paper,
  });

beforeEach(() => {
  mocks.start.mockReset();
  mocks.startFile.mockReset();
  mocks.connect.mockReset();
  paperIs({ available: false, connected: false });
  mocks.api.disconnect.mockReset();
  mocks.api.paper.files.mockReset().mockResolvedValue({
    files: [
      { id: 'f1', name: 'Landing page', folder: 'Web', updatedAt: null },
      { id: 'f2', name: 'Mobile app', folder: null, updatedAt: null },
    ],
    more: false,
  });
  mocks.host = undefined;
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

const code = '<div style={{ width: 1 }} />';

it('imports the pasted code and opens the new file', async () => {
  mocks.start.mockResolvedValue({
    workspaceId: 'made',
    warnings: [],
    dispose: () => {},
  });
  const { user, onImported } = renderButton();
  await user.click(screen.getByRole('button', { name: 'Import Paper' }));
  const submit = screen.getByRole('button', { name: 'Import' });
  expect(submit).toHaveProperty('disabled', true);
  await user.click(screen.getByLabelText('Design copied from Paper'));
  await user.paste(code);
  await user.click(submit);

  await waitFor(() => expect(onImported).toHaveBeenCalledWith('made'));
  const [format, file] = mocks.start.mock.calls[0] as [
    { source: string },
    File,
  ];
  expect(format.source).toBe('paper');
  expect(await file.text()).toBe(code);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('keeps the pasted code when the import could not start', async () => {
  mocks.start.mockRejectedValue(new Error('offline'));
  const { user, onImported } = renderButton();
  await user.click(screen.getByRole('button', { name: 'Import Paper' }));
  const field = screen.getByLabelText('Design copied from Paper');
  await user.click(field);
  await user.paste(code);
  await user.click(screen.getByRole('button', { name: 'Import' }));

  await screen.findByText('Import failed');
  expect(field).toHaveProperty('value', code);
  expect(onImported).not.toHaveBeenCalled();
});

const layers = `<!--<paper-paste-start data-embed="${JSON.stringify({
  topLevelNodeIds: ['a', 'b'],
  nodes: { a: { label: 'Home' }, b: { label: 'About' } },
})}"></paper-paste-start>--><span>Node IDs: a1, b1</span>`;

const importedFile = () => (mocks.start.mock.calls[0] as [unknown, File])[1];

it('shows pasted layers by name and imports their data', async () => {
  mocks.start.mockResolvedValue({
    workspaceId: 'made',
    warnings: [],
    dispose: () => {},
  });
  const { user, onImported } = renderButton();
  await user.click(screen.getByRole('button', { name: 'Import Paper' }));
  const field = screen.getByLabelText('Design copied from Paper');
  fireEvent.paste(field, {
    clipboardData: {
      getData: (type: string) =>
        type === 'text/html' ? layers : 'Node IDs: a1, b1',
    },
  });
  expect(field).toHaveProperty('value', 'Home, About');
  await user.click(screen.getByRole('button', { name: 'Import' }));

  await waitFor(() => expect(onImported).toHaveBeenCalledWith('made'));
  expect(importedFile().name).toBe('Home');
  expect(await importedFile().text()).toBe(layers);
});

it('asks the shell for layers its WebView dropped, until the field is edited', async () => {
  mocks.host = { files: { readClipboardHtml: () => Promise.resolve(layers) } };
  mocks.start.mockRejectedValue(new Error('offline'));
  const { user } = renderButton();
  await user.click(screen.getByRole('button', { name: 'Import Paper' }));
  const field = screen.getByLabelText('Design copied from Paper');
  fireEvent.paste(field, {
    clipboardData: {
      getData: (type: string) =>
        type === 'text/html'
          ? '<span>Node IDs: a1, b1</span>'
          : 'Node IDs: a1, b1',
    },
  });
  await waitFor(() => expect(field).toHaveProperty('value', 'Home, About'));
  await user.clear(field);
  await user.type(field, 'typed');
  await user.click(screen.getByRole('button', { name: 'Import' }));

  await waitFor(() => expect(mocks.start).toHaveBeenCalled());
  expect(await importedFile().text()).toBe('typed');
});

it('keeps what the shell answers too late out of a newer paste', async () => {
  let answer!: (html: string) => void;
  mocks.host = {
    files: {
      readClipboardHtml: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    },
  };
  const { user } = renderButton();
  await user.click(screen.getByRole('button', { name: 'Import Paper' }));
  const field = screen.getByLabelText('Design copied from Paper');
  fireEvent.paste(field, {
    clipboardData: { getData: () => 'Node IDs: a1, b1' },
  });
  await user.clear(field);
  await user.paste(code);
  await act(async () => answer(layers));
  expect(field).toHaveProperty('value', code);
});

it('connects an account and shows its files', async () => {
  paperIs({ available: true, connected: false });
  mocks.connect.mockImplementation(async () => {
    paperIs({ available: true, connected: true });
    return 'connected';
  });
  const { user } = renderButton();
  await user.click(screen.getByRole('button', { name: 'Import Paper' }));
  // Pasting works without an account.
  screen.getByLabelText('Design copied from Paper');
  await user.click(
    await screen.findByRole('button', { name: 'Connect Paper' }),
  );
  await screen.findByRole('checkbox', { name: /Landing page/ });
  expect(screen.queryByRole('button', { name: 'Connect Paper' })).toBeNull();

  mocks.api.disconnect.mockImplementation(async () =>
    paperIs({ available: true, connected: false }),
  );
  await user.click(screen.getByRole('button', { name: 'Disconnect Paper' }));
  await screen.findByRole('button', { name: 'Connect Paper' });
});

it('can open the sign-in again after its window was closed', async () => {
  paperIs({ available: true, connected: false });
  const signals: AbortSignal[] = [];
  mocks.connect.mockImplementation(
    (_tool: string, { signal }: { signal: AbortSignal }) => {
      signals.push(signal);
      return new Promise(() => {});
    },
  );
  const { user } = renderButton();
  await user.click(screen.getByRole('button', { name: 'Import Paper' }));
  await user.click(
    await screen.findByRole('button', { name: 'Connect Paper' }),
  );
  await user.click(
    await screen.findByRole('button', { name: 'Open Paper again' }),
  );
  await waitFor(() => expect(signals).toHaveLength(2));
  expect(signals.map(({ aborted }) => aborted)).toEqual([true, false]);
});

it('imports each chosen file and opens the first', async () => {
  paperIs({ available: true, connected: true });
  mocks.startFile.mockImplementation(async ({ file }: { file: string }) => ({
    workspaceId: `made-${file}`,
    warnings: [],
    dispose: () => {},
  }));
  const { user, onImported } = renderButton();
  await user.click(screen.getByRole('button', { name: 'Import Paper' }));
  await user.click(
    await screen.findByRole('checkbox', { name: /Landing page/ }),
  );
  await user.click(screen.getByRole('checkbox', { name: /Mobile app/ }));
  await user.click(screen.getByRole('button', { name: 'Import 2 files' }));
  await waitFor(() => expect(onImported).toHaveBeenCalled());
  expect(onImported.mock.calls).toEqual([['made-f1']]);
  expect(mocks.startFile).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('searches files, takes a link, and takes a design pasted there', async () => {
  paperIs({ available: true, connected: true });
  mocks.startFile.mockRejectedValue(new Error('offline'));
  const { user } = renderButton();
  await user.click(screen.getByRole('button', { name: 'Import Paper' }));
  const search = await screen.findByLabelText(
    'Search Paper files or paste a link',
  );
  await screen.findByRole('checkbox', { name: /Landing page/ });
  await user.type(search, 'mobile');
  expect(screen.queryByRole('checkbox', { name: /Landing page/ })).toBeNull();
  await user.clear(search);
  const link = 'https://app.paper.design/file/01ABCDEFGHJK/Pa1';
  await user.click(search);
  await user.paste(link);
  await user.click(screen.getByRole('button', { name: 'Import' }));
  await waitFor(() => expect(mocks.startFile).toHaveBeenCalled());
  expect(mocks.startFile.mock.calls[0]![0]).toEqual({
    file: link,
    name: null,
  });

  fireEvent.paste(screen.getByLabelText('Search Paper files or paste a link'), {
    clipboardData: {
      getData: (type: string) => (type === 'text/html' ? layers : ''),
    },
  });
  expect(screen.getByLabelText('Design copied from Paper')).toHaveProperty(
    'value',
    'Home, About',
  );
});

it('opens the file it could make when another could not be, and is done', async () => {
  paperIs({ available: true, connected: true });
  mocks.startFile.mockImplementation(async ({ file }: { file: string }) => {
    if (file === 'f1') throw new Error('offline');
    return { workspaceId: `made-${file}`, warnings: [], dispose: () => {} };
  });
  const { user, onImported } = renderButton();
  await user.click(screen.getByRole('button', { name: 'Import Paper' }));
  await user.click(
    await screen.findByRole('checkbox', { name: /Landing page/ }),
  );
  await user.click(screen.getByRole('checkbox', { name: /Mobile app/ }));
  await user.click(screen.getByRole('button', { name: 'Import 2 files' }));
  await waitFor(() => expect(onImported.mock.calls).toEqual([['made-f2']]));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(mocks.startFile).toHaveBeenCalledTimes(2);
});

it('says when the list cannot be read for the limit, asking once', async () => {
  paperIs({ available: true, connected: true });
  mocks.api.paper.files.mockRejectedValue(
    new ORPCError('DESIGN_TOOL_LIMIT_REACHED'),
  );
  const { user } = renderButton();
  await user.click(screen.getByRole('button', { name: 'Import Paper' }));
  await screen.findByText(/usage limit is used up/);
  expect(mocks.api.paper.files).toHaveBeenCalledTimes(1);
});
