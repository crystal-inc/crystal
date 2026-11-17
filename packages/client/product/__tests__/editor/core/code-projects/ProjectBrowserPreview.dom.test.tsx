import { render, cleanup, waitFor, screen, act } from '@testing-library/react';
import { sha256 } from '@repo/shared';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { createCodeProjectPreviews } from '@/features/editor/core/code-projects/codeProjectPreviews';
import {
  createBrowserContent,
  type BrowserContentRequest,
} from '@/features/editor/core/browser/browserContent';
import { ProjectBrowserPreview } from '@/features/editor/ui/editor/components/ProjectBrowserPreview';
import type { BrowserSession, BrowserState } from '@/platform/BrowserHost';
import type { CodeProject, CodeProjectPreviewState } from '@repo/api-contracts';

const binding = vi.hoisted(() => ({
  owner: null as {
    previews: ReturnType<typeof createCodeProjectPreviews>;
  } | null,
}));
vi.mock('@/features/editor/core/hooks/useEditorTabs', () => ({
  useEditorTabsOwner: () => binding.owner,
}));
afterEach(() => {
  cleanup();
  binding.owner?.previews.dispose();
  binding.owner = null;
});
it('shows Start preview for a stopped process and navigates after the user starts it', async () => {
  let runtime: CodeProjectPreviewState = {
    phase: 'idle',
    attemptId: null,
    url: null,
    step: null,
    error: null,
    logs: '',
    pid: null,
    processGroupId: null,
    logFile: null,
  };
  const commands: string[] = [];
  const previewRecipe = sha256('npm run dev');
  const previews = createCodeProjectPreviews(async (_workspace, input) => {
    commands.push(input.action);
    if (input.action === 'start_preview')
      runtime = { ...runtime, phase: 'starting', attemptId: 'attempt' };
    return {
      project: {
        id: 'app',
        name: 'Storefront',
        workspaceId: 'canvas',
        directory: '/local/project',
        status: 'ready',
        preview: { command: 'npm run dev' },
        runtime,
      },
      activePreviewRecipe: previewRecipe,
    };
  });
  binding.owner = { previews };
  let request!: BrowserContentRequest;
  const content = createBrowserContent(
    { openExternal: async () => {}, create: vi.fn() },
    (value) => {
      request = value;
      return null;
    },
    null,
    {
      workspaceId: 'canvas',
      codeProject: { id: 'app', name: 'Storefront', previewRecipe },
    },
  )!;
  const navigate = vi.spyOn(request, 'navigate');
  render(
    <ProjectBrowserPreview request={request}>
      {(startup) => startup ?? <p>Live preview ready</p>}
    </ProjectBrowserPreview>,
  );
  const start = await screen.findByRole('button', { name: 'Start preview' });
  expect(commands).toContain('preview_status');
  expect(commands).not.toContain('start_preview');
  await userEvent.setup().click(start);
  await screen.findByText('Starting your project');
  runtime = {
    ...runtime,
    phase: 'ready',
    url: 'http://localhost:54321',
    pid: 123,
    processGroupId: 123,
  };
  await waitFor(
    () => expect(navigate).toHaveBeenCalledWith('http://localhost:54321'),
    { timeout: 2500 },
  );
  expect(screen.getByText('Live preview ready')).toBeTruthy();
  expect(
    commands.filter((command) => command === 'start_preview'),
  ).toHaveLength(1);
  runtime = { ...runtime, attemptId: 'replacement-attempt' };
  act(() => {
    previews
      .entry({
        id: 'app',
        name: 'Storefront',
        workspaceId: 'canvas',
        previewRecipe,
      })
      .opened({
        id: 'app',
        name: 'Storefront',
        workspaceId: 'canvas',
        directory: '/local/project',
        status: 'ready',
        preview: { command: 'npm run dev' },
        runtime,
      });
  });
  await waitFor(() => expect(navigate).toHaveBeenCalledTimes(2));
  expect(navigate).toHaveBeenLastCalledWith('http://localhost:54321');
  content.close();
});

const ref = { id: 'app', name: 'App', workspaceId: 'doc' };
const url = 'http://localhost:5173';
const project: CodeProject = {
  ...ref,
  directory: '/projects/app',
  status: 'ready',
  runtime: {
    phase: 'ready',
    attemptId: 'attempt',
    url,
    pid: null,
    processGroupId: null,
    logFile: null,
    step: null,
    error: null,
    logs: '',
  },
};

it('shows a startup error when the project has no saved command', async () => {
  const commands: string[] = [];
  const previews = createCodeProjectPreviews(async (_workspace, input) => {
    commands.push(input.action);
    return { project: { ...project, runtime: undefined } };
  });
  binding.owner = { previews };
  let request!: BrowserContentRequest;
  const content = createBrowserContent(
    { openExternal: async () => {}, create: vi.fn() },
    (value) => {
      request = value;
      return null;
    },
    null,
    { workspaceId: ref.workspaceId, codeProject: ref },
  )!;
  try {
    render(
      <ProjectBrowserPreview request={request}>
        {(startup) => startup}
      </ProjectBrowserPreview>,
    );
    await screen.findByRole('heading', { name: 'Preview couldn’t start' });
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(
      screen.getByText(
        'No preview startup command has been saved for this project.',
      ),
    ).toBeTruthy();
    expect(commands).toEqual(['get']);
  } finally {
    content.close();
  }
});

it('reloads an already open project address on each tool open and navigates to a changed address', async () => {
  let current = project;
  const previews = createCodeProjectPreviews(async () => ({
    project: current,
  }));
  binding.owner = { previews };
  const preview = previews.entry(ref);
  let state: BrowserState = {
    url: null,
    title: 'App',
    loading: false,
    canGoBack: false,
    canGoForward: false,
    error: null,
    errorUrl: null,
    notice: null,
    focused: false,
    profilePersistent: false,
    documentId: 1,
    picking: false,
    selection: null,
  };
  const navigate = vi.fn(async (next: string) => {
    state = { ...state, url: next };
  });
  const reload = vi.fn(async () => {});
  const noop = async () => {};
  const session: BrowserSession = {
    readiness: Promise.resolve(),
    getSnapshot: () => state,
    subscribe: () => () => {},
    navigate,
    reload,
    back: noop,
    forward: noop,
    stop: noop,
    focus: noop,
    updateView: noop,
    close: noop,
  };
  let request!: BrowserContentRequest;
  const content = createBrowserContent(
    { create: () => session, openExternal: noop },
    (value) => {
      request = value;
      return null;
    },
    null,
    { paneId: 'presentation', workspaceId: ref.workspaceId, codeProject: ref },
  )!;
  try {
    preview.opened(project);
    request.start(() => {});
    await act(async () => {
      render(
        <ProjectBrowserPreview request={request}>
          {() => null}
        </ProjectBrowserPreview>,
      );
    });
    expect(navigate).toHaveBeenCalledExactlyOnceWith(url);
    expect(reload).not.toHaveBeenCalled();

    await act(async () => preview.opened(project));
    await act(async () => preview.opened(project));
    expect(reload).toHaveBeenCalledTimes(2);
    expect(navigate).toHaveBeenCalledTimes(1);

    const replacementUrl = 'http://localhost:5174';
    current = {
      ...project,
      runtime: { ...project.runtime!, url: replacementUrl },
    };
    await act(async () => preview.opened(current));
    expect(navigate.mock.calls).toEqual([[url], [replacementUrl]]);
    expect(reload).toHaveBeenCalledTimes(2);
  } finally {
    previews.dispose();
    content.close();
  }
});
