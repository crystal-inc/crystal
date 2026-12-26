import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { SourceImportIR } from '@repo/engine/import';
import { Toaster } from '@repo/ui-kit/feedback/Toaster';
import { clearAllToasts } from '@repo/ui-kit/feedback/notify';
import { ImportPenpotButton } from '@/features/penpot-import/ImportPenpotButton';
import { PenpotImportError } from '@/features/penpot-import/PenpotImportError';
import { ImportJobNotice } from '@/features/import-jobs/ui/ImportJobNotice';
import { importJob } from '@/features/import-jobs/core/importJobs';
import { pickFiles } from '../../_setup/clientHost';
import { renderWithDoc } from '../../_test-utils';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
} from '../workspace-catalog/_fakeCatalog';

const mocks = vi.hoisted(() => ({
  parse: vi.fn(),
  catalog: null as unknown,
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
vi.mock(
  '@/features/penpot-import/background/parsePenpotFileInBackground',
  () => ({ parsePenpotFileInBackground: mocks.parse }),
);
const ir: SourceImportIR = {
  pages: [
    {
      meta: { name: 'Page 1' },
      nodes: [],
      rootIds: [],
      imageNodeAssets: new Map(),
    },
  ],
  assets: new Map(),
  warnings: [{ feature: 'Blend mode', reason: 'replaced' }],
};
vi.mock('@/features/penpot-import/convertToSourceIR', () => ({
  convertPenpotFileToSourceIR: () => ir,
}));
vi.mock('@/features/penpot-import/createGeometryEnvironment', () => ({
  createPenpotImportGeometryEnvironment: () => ({}),
}));

beforeEach(() => {
  mocks.parse.mockReset();
  mocks.catalog = createFakeWorkspaceCatalog().catalog;
});
afterEach(() => {
  vi.restoreAllMocks();
  clearAllToasts();
  cleanup();
});

function pick(file: File) {
  pickFiles.mockResolvedValueOnce({
    status: 'selected',
    files: [
      {
        name: file.name,
        size: file.size,
        mediaType: file.type,
        toFile: async () => file,
      },
    ],
  });
}

function renderButton() {
  const onImported = vi.fn();
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <Toaster />
      <div data-testid='menu'>
        <ImportPenpotButton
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

it('opens the new file and shows nothing more; a failed job offers a retry, never the warnings', async () => {
  mocks.parse.mockRejectedValueOnce(
    new PenpotImportError('unsupported-format', 'old export'),
  );
  mocks.parse.mockResolvedValue({ files: [] });
  const { user, onImported } = renderButton();
  pick(new File([], 'Landing.penpot'));
  await user.click(screen.getByRole('button', { name: 'Import .penpot' }));

  await waitFor(() => expect(onImported).toHaveBeenCalledOnce());
  const workspaceId = onImported.mock.calls[0]![0] as string;
  // The menu keeps only its button: no outcome, no Dismiss / Open file.
  expect(
    within(screen.getByTestId('menu')).getAllByRole('button'),
  ).toHaveLength(1);
  expect(screen.queryByRole('button', { name: 'Open file' })).toBeNull();

  // The opened file says why and offers the retry.
  await renderWithDoc(<ImportJobNotice />, { workspaceId });
  const reason = 'This .penpot file uses an unsupported export format.';
  await screen.findByText(reason);
  await user.click(screen.getByRole('button', { name: 'Retry import' }));
  await waitFor(() => expect(importJob(workspaceId)).toBeUndefined());
  await waitFor(() => expect(screen.queryByText(reason)).toBeNull());
  expect(screen.queryByText(/look a little different/)).toBeNull();
});

it('says why when the file is refused before it exists', async () => {
  const { user, onImported } = renderButton();
  const huge = new File([], 'Huge.penpot');
  Object.defineProperty(huge, 'size', { value: Number.MAX_SAFE_INTEGER });
  pick(huge);
  await user.click(screen.getByRole('button', { name: 'Import .penpot' }));

  await screen.findByText(/This \.penpot file is too large/);
  expect(onImported).not.toHaveBeenCalled();
  expect(mocks.parse).not.toHaveBeenCalled();
});
