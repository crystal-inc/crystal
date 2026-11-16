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
import type { FileHost, PickFilesResult } from '@/platform/ClientHost';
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
  withFolderChooser = false,
  focusChat = vi.fn(),
  startOnProject = true,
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
    if (withFolderChooser) setCurrentDoc(null);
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
      if (input.action === 'connect_folder')
        return {
          project: { ...project, workspaceId: doc.id, connected: true },
        };
      if (input.action === 'list') return { projects: [] };
      if (input.action === 'release')
        return { released: true, retained: false };
      throw Error('Unexpected project action');
    },
  );
  const pickFiles = vi.fn<FileHost['pickFiles']>(async () => ({
    status: 'cancelled',
  }));
  const host = platform.getClientHost();
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    ...host,
    files: { ...host.files, pickFiles },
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
        <EditorCanvases main={<canvas />} onFocusChat={focusChat} />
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
  if (withFolderChooser) {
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
  if (startOnProject)
    await user.click(screen.getByRole('button', { name: 'Show app' }));
  return { user, execute, pickFiles, captured, view, doc, focusChat };
}
function pickedFolder(path: string): PickFilesResult {
  const name = path.split('/').at(-1)!;
  return {
    status: 'selected',
    files: [
      {
        kind: 'directory',
        name,
        localReference: { path, name },
        toFile: async () => {
          throw new Error('Directory has no file bytes');
        },
      },
    ],
  };
}
it('enters and reenters Code idle, allocating only after explicit start and showing actual startup', async () => {
  const { user, execute, captured } = await setup();
  expect(screen.getByRole('heading', { name: 'Start a project' })).toBeTruthy();
  expect(execute).not.toHaveBeenCalled();
  expect(
    screen.queryByRole('button', { name: 'Connect repository' }),
  ).toBeNull();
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
it('offers Bring to code guidance and focuses chat for a repository link', async () => {
  const { user, focusChat, execute } = await setup(true);
  expect(
    screen.getByText('Select frames on the canvas, then choose Bring to code.'),
  ).toBeTruthy();
  await user.click(
    screen.getByRole('button', { name: 'Paste a repository link in chat.' }),
  );
  expect(focusChat).toHaveBeenCalledOnce();
  expect(execute).not.toHaveBeenCalled();
});

it('opens Code on the existing canvas before any project is started', async () => {
  const { user, execute } = await setup(true, false, vi.fn(), false);
  expect(
    screen
      .getByRole('region', { name: 'Main canvas pane' })
      .querySelector('canvas'),
  ).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Show app' })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Design' }));
  await user.click(screen.getByRole('button', { name: 'Code' }));
  expect(screen.getByRole('button', { name: 'Show app' })).toBeTruthy();
  expect(execute).not.toHaveBeenCalled();
});

it('uses the existing canvas instead of a scratch tile and switches without starting a project', async () => {
  const { user, execute } = await setup(true);
  expect(screen.getByRole('button', { name: 'Open canvas' })).toBeTruthy();
  expect(
    screen.queryByRole('heading', { name: 'Start from scratch' }),
  ).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Show canvas' }));
  expect(screen.getByRole('button', { name: 'Show app' })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Show app' }));
  expect(screen.getByRole('heading', { name: 'Start a project' })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Open canvas' }));
  expect(screen.getByRole('button', { name: 'Show app' })).toBeTruthy();
  expect(execute).not.toHaveBeenCalled();
});

it('uses the shared folder chooser and connects only after confirmation', async () => {
  const { user, execute, pickFiles, focusChat } = await setup(false, true);
  await user.click(screen.getByRole('button', { name: 'Choose folder' }));
  expect(screen.getByRole('dialog', { name: 'Connect project' })).toBeTruthy();
  const add = screen.getByRole('button', { name: 'Add folder' });
  await user.click(add);
  expect(execute.mock.calls.every(([, input]) => input.action === 'list')).toBe(
    true,
  );
  pickFiles.mockResolvedValueOnce(pickedFolder('/projects/my app'));
  await user.click(add);
  await screen.findByText('/projects/my app');
  expect(execute.mock.calls.every(([, input]) => input.action === 'list')).toBe(
    true,
  );
  await user.click(screen.getByRole('button', { name: 'Connect project' }));
  await vi.waitFor(() =>
    expect(execute.mock.calls.map(([, input]) => input)).toContainEqual({
      action: 'connect_folder',
      directory: '/projects/my app',
      add: true,
    }),
  );
  expect(focusChat).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog', { name: 'Connect project' })).toBeNull();
});

it('promotes the replacement folder after a missing main project', async () => {
  const { user, execute, pickFiles, captured, doc } = await setup(false, true);
  const oldMain = { ...project, workspaceId: doc.id, connected: true as const };
  const replacement = {
    ...project,
    id: 'replacement',
    directory: '/projects/new',
    workspaceId: doc.id,
  };
  const run = execute.getMockImplementation()!;
  const { status: _status, ...summary } = oldMain;
  execute.mockImplementation(async (workspace, input) => {
    if (input.action === 'list') return { projects: [summary] };
    if (input.action === 'get')
      throw new Error('directory-unavailable: folder moved');
    if (input.action === 'connect_folder') return { project: replacement };
    if (input.action === 'set_main')
      return { project: { ...replacement, connected: true } };
    return run(workspace, input);
  });
  await act(async () => captured.project!.syncConnected(oldMain));
  await user.click(
    screen.getByRole('button', { name: 'Choose another source' }),
  );
  await user.click(screen.getByRole('button', { name: 'Choose folder' }));
  pickFiles.mockResolvedValueOnce(pickedFolder(replacement.directory));
  await user.click(screen.getByRole('button', { name: 'Add folder' }));
  await screen.findByText(replacement.directory);
  await user.click(screen.getByRole('button', { name: 'Connect project' }));
  await vi.waitFor(() =>
    expect(execute.mock.calls.map(([, input]) => input)).toContainEqual({
      action: 'set_main',
      projectId: replacement.id,
    }),
  );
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
  const { execute, captured, view, doc } = await setup();
  const shared = captured.project!;
  execute.mockResolvedValueOnce({
    project: { ...project, workspaceId: doc.id, connected: true },
  });
  await act(async () =>
    shared.syncConnected({ ...project, workspaceId: doc.id }),
  );
  expect(shared.getSnapshot().phase).toBe('opened');
  const page2 = doc.getPage(doc.addPage('Page 2'))!;
  act(() => {
    view.session.binding.state.page.getState().setActivePageId(page2.id);
  });
  expect(captured.project).toBe(shared);
  expect(shared.getSnapshot().phase).toBe('opened');
  expect(execute.mock.calls.map(([, input]) => input)).toEqual([
    { action: 'get', projectId: project.id },
  ]);
});
