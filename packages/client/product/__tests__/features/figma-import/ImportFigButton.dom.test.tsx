import { ORPCError } from '@orpc/client';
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
])('has only the .fig row where the server %s', async (_server, set) => {
  set();
  const { user } = renderButton();
  await waitFor(() => expect(mocks.api.status).toHaveBeenCalled());
  await user.click(screen.getByRole('button', { name: 'Import .fig' }));
  expect(mocks.pick).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'Import Figma' })).toBeNull();
});

it('opens Figma at once, then the window for links, which still takes a .fig file', async () => {
  figmaIs({ available: true, connected: false });
  mocks.connect.mockImplementation(async () => {
    figmaIs({ available: true, connected: true });
    return 'connected';
  });
  const { user } = renderButton();
  await screen.findByRole('button', { name: 'Import Figma' });
  expect(screen.queryByRole('button', { name: 'Import .fig' })).toBeNull();
  await openWindow(user);
  await screen.findByLabelText('Link to a Figma file');
  expect(mocks.connect.mock.calls[0]![0]).toBe('figma');
  const window = within(screen.getByRole('dialog'));
  await user.click(window.getByRole('button', { name: 'Import .fig' }));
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
  await user.click(await screen.findByLabelText('Link to a Figma file'));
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
  await user.click(await screen.findByLabelText('Link to a Figma file'));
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

it('says when there is no link in what was entered', async () => {
  figmaIs({ available: true, connected: true });
  const { user } = renderButton();
  await openWindow(user);
  await user.type(
    await screen.findByLabelText('Link to a Figma file'),
    'https://example.com/design/abcdefghij{Enter}',
  );
  screen.getByText('There is no link to a Figma design file here.');
  expect(mocks.api.figma.inspect).not.toHaveBeenCalled();
});

it('adds typed links one after another and takes one away for good', async () => {
  figmaIs({ available: true, connected: true });
  const { user } = renderButton();
  await openWindow(user);
  const field = await screen.findByLabelText('Link to a Figma file');
  // The second leads to the same place as the first.
  for (const link of ['First', 'First?t=1', 'Second?node-id=1-2'])
    await user.type(field, `${base}/${link}{Enter}`);
  expect(field).toHaveProperty('value', '');
  await screen.findByText('Second');
  await user.click(await screen.findByRole('button', { name: 'Remove First' }));
  expect(screen.queryByText('First')).toBeNull();
  screen.getByText('Second');
  expect(screen.getByRole('button', { name: 'Import' })).toHaveProperty(
    'disabled',
    false,
  );
});

it('asks to sign in again when the connection ended in Figma', async () => {
  figmaIs({ available: true, connected: true });
  mocks.api.figma.inspect.mockRejectedValue(
    new ORPCError('DESIGN_TOOL_NOT_CONNECTED'),
  );
  const { user } = renderButton();
  await openWindow(user);
  await user.click(await screen.findByLabelText('Link to a Figma file'));
  await user.paste(`${base}/First`);
  await screen.findByRole('button', { name: 'Open Figma' });
});
