import { ORPCError } from '@orpc/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from '@repo/ui-kit/feedback/Toaster';
import { clearAllToasts } from '@repo/ui-kit/feedback/notify';
import { ImportFigButton } from '@/features/figma-import/ImportFigButton';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
} from '../workspace-catalog/_fakeCatalog';

const mocks = vi.hoisted(() => ({
  pick: vi.fn(),
  catalog: null as unknown,
  host: undefined as unknown,
  startFile: vi.fn(),
  connect: vi.fn(),
  api: {
    status: vi.fn(),
    disconnect: vi.fn(),
    figma: { inspect: vi.fn() },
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
vi.mock('@/features/figma-import/importFigmaLink', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/features/figma-import/importFigmaLink')
  >()),
  importFigmaLink: mocks.startFile,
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
      identity: { userId: 'ada' },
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
vi.mock('@/shared/pickFilesWithFeedback', () => ({
  pickFilesWithFeedback: mocks.pick,
}));

const figmaIs = (figma: { available: boolean; connected: boolean }) =>
  mocks.api.status.mockResolvedValue({
    figma,
    paper: { available: false, connected: false },
  });

beforeEach(() => {
  mocks.pick.mockReset().mockResolvedValue(null);
  mocks.startFile.mockReset();
  mocks.connect.mockReset();
  mocks.api.disconnect.mockReset();
  mocks.api.figma.inspect
    .mockReset()
    .mockImplementation(async ({ link }: { link: string }) => {
      if (link.includes('Locked')) throw new ORPCError('DESIGN_FILE_NO_ACCESS');
      return {
        key: 'abcdefghij',
        nodeId: link.includes('node-id') ? '1:2' : null,
        name: link.includes('Second') ? 'Second' : 'First',
      };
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
        <ImportFigButton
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

const base = 'https://www.figma.com/design/abcdefghij';
const openWindow = async (user: ReturnType<typeof userEvent.setup>) =>
  user.click(await screen.findByRole('button', { name: 'Import Figma' }));

it.each([
  [
    'cannot connect accounts',
    () => figmaIs({ available: false, connected: false }),
  ],
  [
    'does not know the route',
    () => mocks.api.status.mockRejectedValue(new ORPCError('NOT_FOUND')),
  ],
])('stays the .fig row where the server %s', async (_server, set) => {
  set();
  const { user } = renderButton();
  await waitFor(() => expect(mocks.api.status).toHaveBeenCalled());
  await user.click(screen.getByRole('button', { name: 'Import .fig' }));
  expect(mocks.pick).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('connects the account in its window, and still takes a .fig file', async () => {
  figmaIs({ available: true, connected: false });
  mocks.connect.mockImplementation(async () => {
    figmaIs({ available: true, connected: true });
    return 'connected';
  });
  const { user } = renderButton();
  await openWindow(user);
  await user.click(
    await screen.findByRole('button', { name: 'Connect Figma' }),
  );
  await screen.findByLabelText('Links to Figma files');
  expect(mocks.connect.mock.calls[0]![0]).toBe('figma');
  await user.click(screen.getByRole('button', { name: 'Choose a .fig file' }));
  await waitFor(() => expect(mocks.pick).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('shows where each link leads and imports those that open, each into its own file', async () => {
  figmaIs({ available: true, connected: true });
  let made = 0;
  mocks.startFile.mockImplementation(async () => ({
    workspaceId: `made-${++made}`,
    warnings: [],
    dispose: () => {},
  }));
  const { user, onImported } = renderButton();
  await openWindow(user);
  await user.click(await screen.findByLabelText('Links to Figma files'));
  await user.paste(
    `${base}/First\n${base}/Second?node-id=1-2\n${base}/Locked\n${base}/First`,
  );
  const list = await screen.findByLabelText('Figma files');
  await screen.findByText('Your Figma account cannot open this file.');
  expect([...list.children].map((row) => row.textContent)).toEqual([
    'FirstWhole file',
    'SecondLinked part',
    `${base}/LockedYour Figma account cannot open this file.`,
  ]);
  await user.click(screen.getByRole('button', { name: 'Import 2 files' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(onImported).not.toHaveBeenCalled();
  expect(
    mocks.startFile.mock.calls.map(([file]) => (file as { name: string }).name),
  ).toEqual(['First', 'Second']);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('waits for every link, takes each place once and reads links whole', async () => {
  figmaIs({ available: true, connected: true });
  mocks.startFile.mockResolvedValue({
    workspaceId: 'made',
    warnings: [],
    dispose: () => {},
  });
  let answerSlow = () => {};
  mocks.api.figma.inspect.mockImplementation(
    async ({ link }: { link: string }) => {
      if (link.includes('Slow'))
        await new Promise<void>((resolve) => (answerSlow = resolve));
      return link.includes('Slow')
        ? { key: 'slowslowslow', nodeId: null, name: 'Slow' }
        : { key: 'abcdefghij', nodeId: 'I1:2;3:4', name: 'Inside' };
    },
  );
  const { user } = renderButton();
  await openWindow(user);
  await user.click(await screen.findByLabelText('Links to Figma files'));
  const inside = `${base}/A,B?node-id=I1-2;3-4`;
  await user.paste(`${inside}&t=x, ${inside}&t=y;${base}/Slow.`);
  await screen.findByText('Inside');
  expect(
    mocks.api.figma.inspect.mock.calls.map(([{ link }]) =>
      (link as string).slice(base.length),
    ),
  ).toEqual([
    '/A,B?node-id=I1-2;3-4&t=x',
    '/A,B?node-id=I1-2;3-4&t=y',
    '/Slow',
  ]);
  const submit = screen.getByRole<HTMLButtonElement>('button', {
    name: 'Import',
  });
  expect(submit.disabled).toBe(true);
  answerSlow();
  await user.click(
    await screen.findByRole('button', { name: 'Import 2 files' }),
  );
  await waitFor(() => expect(mocks.startFile).toHaveBeenCalledTimes(2));
});

it('says when there is no link, and disconnects', async () => {
  figmaIs({ available: true, connected: true });
  mocks.api.disconnect.mockImplementation(async () => {
    figmaIs({ available: true, connected: false });
    return { tool: 'figma' };
  });
  const { user } = renderButton();
  await openWindow(user);
  await user.click(await screen.findByLabelText('Links to Figma files'));
  await user.paste('https://example.com/design/abcdefghij');
  expect(
    screen.getByText('There is no link to a Figma design file here.'),
  ).toBeTruthy();
  expect(mocks.api.figma.inspect).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Disconnect Figma' }));
  await screen.findByRole('button', { name: 'Connect Figma' });
});
