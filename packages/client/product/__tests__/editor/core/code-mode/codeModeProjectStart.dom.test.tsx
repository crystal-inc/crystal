import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { signedInProductAuth } from '@test/features/auth/_testProductRuntime';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useMountEffect } from '@repo/shared/react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createTestNode } from '@repo/engine/testing';
import type {
  CodeProjectLocalInput,
  CodeProjectLocalResult,
} from '@repo/api-contracts';
import * as platform from '@/platform';
import type { FileHost, PickDirectoryResult } from '@/platform/ClientHost';
import {
  CodeModeProvider,
  useCodeModeOwner,
  useCodeModeProject,
  useEditorMode,
} from '@/features/editor/core/code-mode/CodeModeContext';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { EditorSpaceProvider } from '@/features/editor/core/workspace/EditorSpaceContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { EditorModeSwitch } from '@/features/editor/templates/primary/EditorModeSwitch';
import { EditorCanvases } from '@/features/editor/ui/editor/components/EditorCanvases';
import type { createCodeModeProject } from '@/features/editor/core/code-mode/codeModeProject';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(
    function (this: HTMLElement) {
      return Number.parseFloat(this.style.width) || 1200;
    },
  );
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(
    function (this: HTMLElement) {
      return Number.parseFloat(this.style.height) || 800;
    },
  );
  // Rnd measures its translated box relative to its parent; jsdom has no layout.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: HTMLElement) {
      const translate = this.style.transform.match(
        /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/,
      );
      return new DOMRect(
        Number(translate?.[1] ?? 0),
        Number(translate?.[2] ?? 0),
        Number.parseFloat(this.style.width) || 1200,
        Number.parseFloat(this.style.height) || 800,
      );
    },
  );
});
const dispose: (() => Promise<void>)[] = [];
afterEach(async () => {
  cleanup();
  for (const close of dispose.splice(0)) await close();
  vi.restoreAllMocks();
});
const project = {
  id: 'chosen',
  name: 'Chosen',
  directory: '/projects/chosen',
  status: 'ready' as const,
};
async function setup(
  hasDesign = false,
  repositories?: platform.RepositoryHost,
) {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const page = doc.getPages()[0]!;
  if (hasDesign)
    page.sceneGraph.addNode({ ...createTestNode('frame'), id: 'design' });
  const view = createPageCanvasSession(
    doc,
    page,
    {
      viewId: 'main-canvas',
      paneId: 'main',
      resource: { kind: 'canvas', key: doc.id },
    },
    () => true,
  );
  dispose.push(async () => {
    if (repositories) setCurrentDoc(null);
    view.close();
    await doc.destroy();
  });
  const execute = vi.fn(
    async (
      _workspace: string,
      input: CodeProjectLocalInput,
    ): Promise<CodeProjectLocalResult> => {
      if (input.action === 'reserve')
        return { reservation: { project, leaseId: input.leaseId } };
      if (input.action === 'connect_folder') return { project };
      if (input.action === 'list') return { projects: [] };
      if (input.action === 'release')
        return { released: true, retained: false };
      throw Error('Unexpected project action');
    },
  );
  const pickDirectory = vi.fn<NonNullable<FileHost['pickDirectory']>>(
    async () => ({ status: 'cancelled' }),
  );
  const host = platform.getClientHost();
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    ...host,
    files: { ...host.files, pickDirectory },
    localAi: {
      bindPrincipal: async () => {},
      deviceId: async () => 'device',
      publicKey: async () => 'key',
      signDeviceChallenge: async () => 'sig',
      discover: async () => ({ models: [], diagnostics: [] }),
      execute: () => ({
        [Symbol.asyncIterator]: () => ({
          next: async () => ({ done: true, value: undefined }),
        }),
      }),
      acknowledge: async () => {},
      status: async () => null,
      dispose: async () => {},
      codeProject: execute,
      ...(repositories ? { repositories } : {}),
    },
  });
  const captured: { project?: ReturnType<typeof createCodeModeProject> } = {};
  function Fixture() {
    const owner = useCodeModeOwner()!;
    const current = useCodeModeProject()!;
    const mode = useEditorMode();
    useMountEffect(() => {
      captured.project = current;
      return current.bindPreview(() => true);
    });
    return (
      <div style={{ position: 'relative', width: 1200, height: 800 }}>
        <EditorModeSwitch
          mode={mode}
          onChange={(next) => {
            owner.setBounds({
              application: { x: 0, y: 0, width: 1200, height: 800 },
              preview: { x: 400, y: 60, width: 780, height: 720 },
            });
            owner.setMode(next);
          }}
        />
        <EditorCanvases main={<canvas />} />
      </div>
    );
  }
  const editor = (
    <WorkspaceDocProvider value={doc}>
      <CanvasSessionProvider value={view.session}>
        <EditorSpaceProvider>
          <CodeModeProvider>
            <Fixture />
          </CodeModeProvider>
        </EditorSpaceProvider>
      </CanvasSessionProvider>
    </WorkspaceDocProvider>
  );
  if (repositories) {
    setCurrentDoc(doc);
    const client = new QueryClient();
    dispose.push(async () => {
      client.clear();
    });
    render(
      <QueryClientProvider client={client}>
        <AuthServicesProvider {...signedInProductAuth()}>
          {editor}
        </AuthServicesProvider>
      </QueryClientProvider>,
    );
  } else render(editor);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Code' }));
  return { user, execute, pickDirectory, captured, view, doc };
}
it('enters and reenters Code idle, allocating only after explicit start and showing actual startup', async () => {
  const { user, execute, captured } = await setup();
  expect(screen.getByRole('heading', { name: 'Start a project' })).toBeTruthy();
  expect(execute).not.toHaveBeenCalled();
  expect(
    screen.getByRole<HTMLButtonElement>('button', {
      name: 'Connect repository',
    }).disabled,
  ).toBe(true);
  expect(screen.queryByText('Starting project…')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Design' }));
  await user.click(screen.getByRole('button', { name: 'Code' }));
  expect(execute).not.toHaveBeenCalled();
  let resolve!: (value: CodeProjectLocalResult) => void;
  execute.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  let opening!: Promise<void>;
  act(() => {
    opening = captured.project!.ensure();
  });
  expect(screen.getByRole('status').textContent).toContain('Starting project…');
  await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce());
  const input = execute.mock.calls[0]![1];
  await act(async () =>
    resolve({
      reservation: {
        project,
        leaseId: input.action === 'reserve' ? input.leaseId : null,
      },
    }),
  );
  await act(async () => opening);
  expect(captured.project!.getSnapshot().phase).toBe('opened');
});
it('offers the source chooser when the connected folder can no longer be opened', async () => {
  const { user, execute, captured, doc } = await setup();
  execute.mockRejectedValueOnce(
    new Error('directory-unavailable: folder moved'),
  );
  await act(async () => {
    await captured.project!.syncConnected({
      id: project.id,
      name: project.name,
      workspaceId: doc.id,
    });
  });
  expect(screen.getByRole('status').textContent).toContain('folder moved');
  await user.click(
    screen.getByRole('button', { name: 'Choose another source' }),
  );
  expect(screen.getByRole('heading', { name: 'Start a project' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Choose folder' })).toBeTruthy();
  expect(execute.mock.calls.map((call) => call[1].action)).toEqual(['get']);
});
it('loads the GitHub catalogue on entering Code before opening the picker', async () => {
  const account = { id: 1, login: 'alex' };
  const host = {
    status: vi.fn<platform.RepositoryHost['status']>(async () => ({
      account,
      tools: {
        git: { available: true, source: 'system' },
        github: { available: true, source: 'system' },
      },
    })),
    repositories: vi.fn<platform.RepositoryHost['repositories']>(async () => ({
      account,
      repositories: [],
    })),
    connect: vi.fn<platform.RepositoryHost['connect']>(),
    clone: vi.fn<platform.RepositoryHost['clone']>(),
  } satisfies platform.RepositoryHost;
  const { user } = await setup(false, host);

  await vi.waitFor(() => expect(host.repositories).toHaveBeenCalledOnce());
  expect(screen.getByRole('heading', { name: 'Start a project' })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Connect repository' }));
  await screen.findByText('No matching repositories');
  expect(host.status).toHaveBeenCalledOnce();
  expect(host.repositories).toHaveBeenCalledOnce();
  expect(host.connect).not.toHaveBeenCalled();
  expect(host.clone).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByRole('heading', { name: 'Start a project' })).toBeTruthy();
});

it('uses the shared multi-project connection flow inline and imports after the chooser closes', async () => {
  const account = { id: 1, login: 'alex' };
  const host = {
    status: vi.fn<platform.RepositoryHost['status']>(async () => ({
      account,
      tools: {
        git: { available: true, source: 'system' },
        github: { available: true, source: 'system' },
      },
    })),
    repositories: vi.fn<platform.RepositoryHost['repositories']>(async () => ({
      account,
      repositories: ['website', 'components'].map((name, index) => ({
        id: index + 1,
        owner: 'acme',
        name,
        fullName: `acme/${name}`,
        private: true,
        defaultBranch: 'main',
        htmlUrl: `https://github.com/acme/${name}`,
      })),
    })),
    connect: vi.fn<platform.RepositoryHost['connect']>(),
    clone: vi.fn<platform.RepositoryHost['clone']>(),
  } satisfies platform.RepositoryHost;
  const { user, doc } = await setup(false, host);
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  host.clone.mockImplementation(async (workspaceId, source) => {
    await pending;
    return {
      ...project,
      workspaceId,
      name: source.kind === 'github' ? source.name : 'url',
    };
  });
  try {
    await user.click(
      screen.getByRole('button', { name: 'Connect repository' }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(await screen.findByRole('checkbox', { name: /website/ }));
    await user.click(screen.getByRole('checkbox', { name: /components/ }));
    await user.click(
      screen.getByRole('button', { name: 'Add 2 repositories' }),
    );
    expect(
      screen.getByRole('heading', { name: 'Connect project' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove website' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Remove components' }),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Add repository' }));
    await user.click(await screen.findByRole('button', { name: 'Back' }));
    expect(screen.getByRole('button', { name: 'Remove website' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Remove components' }),
    ).toBeTruthy();
    expect(host.clone).not.toHaveBeenCalled();
    await user.click(
      screen.getByRole('button', { name: 'Connect 2 projects' }),
    );
    expect(
      screen.getByRole('heading', { name: 'Start a project' }),
    ).toBeTruthy();
    await vi.waitFor(() =>
      expect(host.clone).toHaveBeenCalledWith(
        doc.id,
        {
          kind: 'github',
          accountId: 1,
          repositoryId: 1,
          owner: 'acme',
          name: 'website',
        },
        expect.any(Function),
        expect.any(AbortSignal),
        true,
      ),
    );
  } finally {
    await act(async () => {
      finish();
      await pending;
    });
  }
  await vi.waitFor(() => expect(host.clone).toHaveBeenCalledTimes(2));
});
it('uses the existing canvas instead of a scratch tile and switches without starting a project', async () => {
  const { user, execute } = await setup(true);
  expect(screen.getByRole('button', { name: 'Open canvas' })).toBeTruthy();
  expect(
    screen.queryByRole('heading', { name: 'Start from scratch' }),
  ).toBeNull();
  const canvasHint =
    'Click PiP, then select an element to give Crystal context.';
  const openCanvas = screen.getByRole('button', { name: 'Open canvas' });
  expect(screen.queryByText(canvasHint)).toBeNull();
  await user.hover(openCanvas);
  expect(screen.getByText(canvasHint)).toBeTruthy();
  await user.unhover(openCanvas);
  expect(screen.queryByText(canvasHint)).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Show canvas' }));
  expect(screen.getByRole('button', { name: 'Show app' })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Show app' }));
  expect(screen.getByRole('heading', { name: 'Start a project' })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Open canvas' }));
  expect(screen.getByRole('button', { name: 'Show app' })).toBeTruthy();
  expect(execute).not.toHaveBeenCalled();
});

it('cancels GitHub authorization by returning to the source chooser in Code', async () => {
  const tools = {
    git: { available: true, source: 'system' as const },
    github: { available: true, source: 'system' as const },
  };
  let authorizationSignal: AbortSignal | undefined;
  const host = {
    status: vi.fn<platform.RepositoryHost['status']>(async () => ({
      account: null,
      tools,
    })),
    repositories: vi.fn<platform.RepositoryHost['repositories']>(),
    connect: vi.fn<platform.RepositoryHost['connect']>(
      async ({ onAuthorization }, signal) => {
        authorizationSignal = signal;
        onAuthorization({
          id: 'login',
          userCode: 'ABCD-EFGH',
          verificationUri: 'https://github.com/login/device',
        });
        return new Promise(() => {});
      },
    ),
    clone: vi.fn<platform.RepositoryHost['clone']>(),
  } satisfies platform.RepositoryHost;
  const { user } = await setup(false, host);
  await user.click(screen.getByRole('button', { name: 'Connect repository' }));
  await user.click(
    await screen.findByRole('button', { name: 'Continue with GitHub' }),
  );
  expect(screen.getByText('ABCD-EFGH')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByRole('heading', { name: 'Start a project' })).toBeTruthy();
  expect(authorizationSignal?.aborted).toBe(true);
});
it('does not start on folder cancellation, then connects the directory the user chooses', async () => {
  const { user, execute, pickDirectory, captured } = await setup();
  await user.click(screen.getByRole('button', { name: 'Choose folder' }));
  expect(execute).not.toHaveBeenCalled();
  expect(screen.getByRole('heading', { name: 'Start a project' })).toBeTruthy();
  pickDirectory.mockResolvedValueOnce({
    status: 'selected',
    directory: '/projects/my app',
  });
  await user.click(screen.getByRole('button', { name: 'Choose folder' }));
  await vi.waitFor(() =>
    expect(captured.project!.getSnapshot().phase).toBe('opened'),
  );
  expect(execute.mock.calls.map((call) => call[1])).toEqual([
    { action: 'connect_folder', directory: '/projects/my app' },
  ]);
});
it('ignores folder selection completed after leaving Code', async () => {
  const { user, execute, pickDirectory } = await setup();
  let resolve!: (value: PickDirectoryResult) => void;
  pickDirectory.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  await user.click(screen.getByRole('button', { name: 'Choose folder' }));
  await user.click(screen.getByRole('button', { name: 'Design' }));
  await act(async () =>
    resolve({ status: 'selected', directory: '/projects/late' }),
  );
  expect(execute).not.toHaveBeenCalled();
});

it('accepts native button activation on the idle PiP without a pointer sequence or project', async () => {
  const { execute } = await setup(true);
  fireEvent.click(screen.getByRole('button', { name: 'Show canvas' }));
  expect(screen.getByRole('button', { name: 'Show app' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Show app' }));
  expect(screen.getByRole('button', { name: 'Show canvas' })).toBeTruthy();
  expect(execute).not.toHaveBeenCalled();
});

it('keeps window drags separate from button activation and allows the next ordinary click', async () => {
  const { user, execute } = await setup(true);
  const pip = screen.getByRole('button', { name: 'Show canvas' });
  await user.pointer([
    {
      target: pip,
      keys: '[MouseLeft>]',
      coords: { clientX: 960, clientY: 600 },
    },
    { coords: { clientX: 920, clientY: 560 } },
    { keys: '[/MouseLeft]' },
  ]);
  expect(screen.getByRole('button', { name: 'Show canvas' })).toBeTruthy();
  await user.click(pip);
  expect(screen.getByRole('button', { name: 'Show app' })).toBeTruthy();
  expect(execute).not.toHaveBeenCalled();
});

it('treats tiny pointer jitter as a click rather than a window drag', async () => {
  const { user, execute } = await setup(true);
  await user.pointer([
    {
      target: screen.getByRole('button', { name: 'Show canvas' }),
      keys: '[MouseLeft>]',
      coords: { clientX: 700, clientY: 600 },
    },
    { coords: { clientX: 701, clientY: 601 } },
    { keys: '[/MouseLeft]' },
  ]);
  expect(screen.getByRole('button', { name: 'Show app' })).toBeTruthy();
  expect(execute).not.toHaveBeenCalled();
});

it('offers Build from canvas on an empty page, without a scratch action or allocation', async () => {
  const { user, execute } = await setup(false);
  expect(screen.getByRole('button', { name: 'Open canvas' })).toBeTruthy();
  expect(
    screen.queryByRole('heading', { name: 'Start from scratch' }),
  ).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Open canvas' }));
  expect(screen.getByRole('button', { name: 'Show app' })).toBeTruthy();
  expect(execute).not.toHaveBeenCalled();
});

it('retains one workspace project when moving from an empty page to another page', async () => {
  const { user, execute, pickDirectory, captured, view, doc } =
    await setup(false);
  const shared = captured.project!;
  pickDirectory.mockResolvedValueOnce({
    status: 'selected',
    directory: '/projects/shared',
  });
  await user.click(screen.getByRole('button', { name: 'Choose folder' }));
  await vi.waitFor(() => expect(shared.getSnapshot().phase).toBe('opened'));
  const page2 = doc.getPage(doc.addPage('Page 2'))!;
  act(() => {
    view.session.binding.state.page.getState().setActivePageId(page2.id);
  });
  expect(captured.project).toBe(shared);
  expect(shared.getSnapshot().phase).toBe('opened');
  expect(
    execute.mock.calls.map(([workspace, input]) => ({ workspace, input })),
  ).toEqual([
    {
      workspace: doc.id,
      input: { action: 'connect_folder', directory: '/projects/shared' },
    },
  ]);
});
