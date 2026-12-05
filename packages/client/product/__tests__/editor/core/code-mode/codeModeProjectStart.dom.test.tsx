import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { useMountEffect } from '@repo/shared/react';
import { sha256 } from '@repo/shared';
import { installEmbeddedBrowserFixture } from '@test/_embeddedBrowserFixture';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type {
  CodeProject,
  CodeProjectLocalInput,
  CodeProjectLocalResult,
  CodeProjectPreviewState,
} from '@repo/api-contracts';
import { signedInProductAuth } from '@test/features/auth/_testProductRuntime';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import * as platform from '@/platform';
import {
  CodeModeProvider,
  useCodeModeOwner,
  useEditorMode,
} from '@/features/editor/core/code-mode/CodeModeContext';
import { createBrowserContent } from '@/features/editor/core/browser/browserContent';
import { CodeProjectWorkspaceAttachment } from '@/features/editor/core/code-projects/CodeProjectWorkspaceAttachment';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import {
  EditorTabsProvider,
  useEditorTabsOwner,
} from '@/features/editor/core/hooks/useEditorTabs';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { EditorSpaceProvider } from '@/features/editor/core/workspace/EditorSpaceContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { EditorModeSwitch } from '@/features/editor/templates/primary/EditorModeSwitch';
import { EditorCanvases } from '@/features/editor/ui/editor/components/EditorCanvases';
import { BrowserView } from '@/features/editor/ui/editor/components/BrowserView';

const ready: CodeProjectPreviewState = {
  phase: 'ready',
  attemptId: 'web-attempt',
  url: 'http://localhost:5173/apps/storefront',
  pid: 123,
  processGroupId: 123,
  logFile: null,
  step: null,
  error: null,
  logs: '',
};

const dispose: (() => Promise<void>)[] = [];
afterEach(async () => {
  cleanup();
  for (const close of dispose.splice(0)) await close();
  vi.restoreAllMocks();
});

async function setup(initialRuntime = ready) {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const page = doc.getPages()[0]!;
  const ownerId = crypto.randomUUID();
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
  const client = new QueryClient();
  setCurrentDoc(doc);
  dispose.push(async () => {
    setCurrentDoc(null);
    client.clear();
    view.close();
    await doc.destroy();
  });
  const project: CodeProject = {
    id: 'mixed-repo',
    name: 'Storefront',
    directory: '/projects/mixed-repo',
    workspaceId: doc.id,
    connected: true,
    status: 'ready',
    preview: { command: 'pnpm --dir apps/storefront dev' },
    runtime: initialRuntime,
  };
  const otherProject: CodeProject = {
    ...project,
    id: 'other-project',
    name: 'Other web app',
    preview: { command: 'pnpm --dir apps/other dev' },
    runtime: { ...ready, url: 'http://localhost:5175/apps/other' },
  };
  const restartRecipe = sha256(project.preview!.command);
  let activeRecipe = restartRecipe;
  const execute = vi.fn(
    async (
      _workspace: string,
      input: CodeProjectLocalInput,
    ): Promise<CodeProjectLocalResult> => {
      if (input.action === 'list')
        return {
          projects: [project, otherProject].map(
            ({ id, workspaceId, name, directory, connected }) => ({
              id,
              workspaceId,
              name,
              directory,
              connected,
            }),
          ),
        };
      if ('projectId' in input && input.projectId === otherProject.id)
        return {
          project: otherProject,
          activePreviewRecipe: sha256(otherProject.preview!.command),
        };
      if (input.action === 'get') return { project };
      if (input.action === 'preview_status')
        return {
          project,
          activePreviewRecipe: activeRecipe,
          restartPreviewRecipe: restartRecipe,
        };
      if (input.action === 'start_preview') {
        if (input.expectedRecipe !== restartRecipe)
          throw Error('Unexpected preview recipe');
        project.runtime = {
          ...ready,
          phase: 'starting',
          attemptId: 'manual-restart',
        };
        return { project };
      }
      throw Error('Unexpected project action');
    },
  );
  let publish:
    | ((project: CodeProject, signal: AbortSignal) => void | Promise<void>)
    | undefined;
  const currentHost = platform.getClientHost();
  const clientHost: platform.ClientHost = {
    ...currentHost,
    localAi: {
      bindPrincipal: async () => {},
      deviceId: async () => 'device',
      publicKey: async () => 'key',
      signDeviceChallenge: async () => 'signature',
      discover: async () => ({ models: [], diagnostics: [] }),
      async *execute() {},
      acknowledge: async () => {},
      status: async () => null,
      dispose: async () => {},
      codeProject: execute,
      registerCodeProjectWorkspace: (_workspace, _principal, open) => {
        publish = open;
        return () => {
          publish = undefined;
        };
      },
    },
  };
  vi.spyOn(platform, 'getClientHost').mockReturnValue(clientHost);
  const browser = installEmbeddedBrowserFixture(clientHost);
  dispose.push(async () => browser.restore());
  const createGuest = browser.create.getMockImplementation()!;
  const navigate = vi.fn(async (_url: string) => {});
  let delayClose: Promise<void> | undefined;
  browser.create.mockImplementation((options) => {
    const guest = createGuest(options);
    let closing: Promise<void> | undefined;
    return {
      ...guest,
      close() {
        if (closing) return closing;
        const wait = delayClose;
        delayClose = undefined;
        return (closing = Promise.resolve(wait).then(() => guest.close()));
      },
      navigate: async (url) => {
        await navigate(url);
      },
    };
  });
  function Fixture() {
    const owner = useCodeModeOwner()!;
    const mode = useEditorMode();
    const tabs = useEditorTabsOwner();
    useMountEffect(() => {
      tabs.controller.open(
        { kind: 'canvas', workspaceId: doc.id, pageId: page.id },
        page.name,
      );
    });
    return (
      <>
        <EditorModeSwitch mode={mode} onChange={owner.setMode} />
        <CodeProjectWorkspaceAttachment document={doc} />
        <EditorCanvases main={<canvas />} />
      </>
    );
  }
  const mount = () =>
    render(
      <QueryClientProvider client={client}>
        <AuthServicesProvider {...signedInProductAuth()}>
          <WorkspaceDocProvider value={doc}>
            <CanvasSessionProvider value={view.session}>
              <EditorTabsProvider
                ownerId={ownerId}
                createCanvas={() => null}
                createBrowser={(paneId, url, workspaceId, codeProject) =>
                  createBrowserContent(
                    clientHost.browser,
                    (request) => <BrowserView request={request} />,
                    url,
                    { paneId, workspaceId, codeProject },
                  )
                }
              >
                <EditorSpaceProvider>
                  <CodeModeProvider>
                    <Fixture />
                  </CodeModeProvider>
                </EditorSpaceProvider>
              </EditorTabsProvider>
            </CanvasSessionProvider>
          </WorkspaceDocProvider>
        </AuthServicesProvider>
      </QueryClientProvider>,
    );
  const user = userEvent.setup();
  const requestOpen = (selected: CodeProject) =>
    publish!(selected, new AbortController().signal);
  const open = (selected = project) =>
    act(async () => {
      await requestOpen(selected);
    });
  const starts = () =>
    execute.mock.calls.filter(([, input]) => input.action === 'start_preview');
  return {
    mount,
    user,
    open,
    starts,
    execute,
    navigate,
    page,
    project,
    otherProject,
    close: browser.close,
    requestOpen,
    deferNextClose() {
      let resume!: () => void;
      delayClose = new Promise<void>((resolve) => {
        resume = resolve;
      });
      return resume;
    },
    changeActiveRecipe(command: string) {
      activeRecipe = sha256(command);
    },
  };
}

it('enters Code on the existing canvas without opening a preview for the connected mixed repository', async () => {
  const f = await setup();
  const view = f.mount();
  const canvas = view.container.querySelector('canvas');
  await f.user.click(screen.getByRole('switch', { name: 'Code mode' }));
  expect(
    screen.getByRole('region', { name: 'Main canvas pane' }).contains(canvas),
  ).toBe(true);
  expect(screen.queryByRole('region', { name: 'App preview' })).toBeNull();
  expect(screen.queryByRole('region', { name: 'App pane' })).toBeNull();
  expect(f.execute.mock.calls.map(([, request]) => request.action)).toEqual([
    'list',
  ]);
  expect(f.navigate).not.toHaveBeenCalled();
});

it('opens the explicitly chosen web preview, refreshes it in place, and reconnects after reopening the editor', async () => {
  const f = await setup();
  const view = f.mount();
  await f.user.click(screen.getByRole('switch', { name: 'Code mode' }));
  await f.open();
  await screen.findByLabelText('Browser');
  await waitFor(() => expect(f.navigate).toHaveBeenCalledWith(ready.url));
  const dock = () =>
    within(screen.getByRole('tablist', { name: 'Code preview tabs' }));
  await f.user.click(dock().getByRole('tab', { name: f.page.name }));
  expect(
    dock()
      .getByRole('tab', { name: f.page.name })
      .getAttribute('aria-selected'),
  ).toBe('true');
  await f.open();
  expect(
    dock()
      .getByRole('tab', { name: f.page.name })
      .getAttribute('aria-selected'),
  ).toBe('true');
  expect(screen.queryByRole('region', { name: 'App preview' })).toBeNull();
  await f.user.click(dock().getByRole('tab', { name: f.project.name }));
  expect(
    dock()
      .getByRole('tab', { name: f.project.name })
      .getAttribute('aria-selected'),
  ).toBe('true');
  view.unmount();

  f.mount();
  await screen.findByLabelText('Browser');
  expect(
    dock()
      .getByRole('tab', { name: f.project.name })
      .getAttribute('aria-selected'),
  ).toBe('true');
  expect(f.starts()).toHaveLength(0);
});

it('starts the restored stopped target after the user clicks even when another recipe was saved', async () => {
  const f = await setup();
  const view = f.mount();
  await f.user.click(screen.getByRole('switch', { name: 'Code mode' }));
  await f.open();
  await screen.findByLabelText('Browser');
  view.unmount();

  f.project.runtime = { ...ready, phase: 'stopped' };
  f.project.preview = { command: 'pnpm --dir apps/different dev' };
  f.mount();
  const start = await screen.findByRole('button', { name: 'Start preview' });
  expect(f.starts()).toHaveLength(0);
  await f.user.click(start);
  await waitFor(() => expect(f.starts()).toHaveLength(1));
});

it('retires the restored project guest when a different preview is explicitly opened', async () => {
  const f = await setup();
  const view = f.mount();
  await f.user.click(screen.getByRole('switch', { name: 'Code mode' }));
  await f.open();
  await screen.findByLabelText('Browser');
  view.unmount();

  f.mount();
  await screen.findByLabelText('Browser');
  const closedBeforeReplacement = f.close.mock.calls.length;
  await f.open(f.otherProject);
  expect(f.close).toHaveBeenCalledTimes(closedBeforeReplacement + 1);
  const dock = within(
    screen.getByRole('tablist', { name: 'Code preview tabs' }),
  );
  expect(dock.queryByRole('tab', { name: f.project.name })).toBeNull();
  expect(
    dock.getByRole('tab', { name: f.otherProject.name, selected: true }),
  ).toBeTruthy();
  expect(f.starts()).toHaveLength(0);
});

it('keeps a restored tab bound to the saved web target when a different recipe is configured', async () => {
  const f = await setup();
  const view = f.mount();
  await f.user.click(screen.getByRole('switch', { name: 'Code mode' }));
  await f.open();
  await screen.findByLabelText('Browser');
  view.unmount();

  f.project.preview = { command: 'pnpm --dir apps/admin dev' };
  f.changeActiveRecipe(f.project.preview.command);
  f.project.runtime = {
    ...ready,
    url: 'http://localhost:5177/apps/admin',
    attemptId: 'admin-attempt',
  };
  f.navigate.mockClear();
  f.mount();
  await screen.findByText(
    'The startup command for this preview tab has changed.',
  );
  expect(screen.queryByRole('button', { name: 'Start preview' })).toBeNull();
  expect(f.navigate).not.toHaveBeenCalled();
  expect(f.starts()).toHaveLength(0);
});

it('preserves a newer deliberate Canvas selection while a project preview is being replaced', async () => {
  const f = await setup();
  f.mount();
  await f.user.click(screen.getByRole('switch', { name: 'Code mode' }));
  await f.open();
  await screen.findByLabelText('Browser');
  const dock = within(
    screen.getByRole('tablist', { name: 'Code preview tabs' }),
  );
  const canvas = dock.getByRole('tab', { name: f.page.name });
  await f.user.click(canvas);

  const resume = f.deferNextClose();
  let opening!: ReturnType<typeof f.requestOpen>;
  act(() => {
    opening = f.requestOpen(f.otherProject);
  });
  await f.user.click(canvas);
  resume();
  await act(async () => {
    await opening;
  });

  expect(dock.getByRole('tab', { name: f.page.name, selected: true })).toBe(
    canvas,
  );
  expect(
    dock.getByRole('tab', { name: f.otherProject.name, selected: false }),
  ).toBeTruthy();
});
