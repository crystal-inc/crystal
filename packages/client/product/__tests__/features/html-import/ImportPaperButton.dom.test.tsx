import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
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

beforeEach(() => {
  mocks.start.mockReset();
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
