import { render, cleanup, waitFor, screen, act } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createCodeProjectPreviews } from '@/features/editor/core/code-projects/codeProjectPreviews';
import {
  createBrowserContent,
  type BrowserContentRequest,
} from '@/features/editor/core/browser/browserContent';
import { ProjectBrowserPreview } from '@/features/editor/ui/editor/components/ProjectBrowserPreview';
import type { CodeProjectPreviewState } from '@repo/api-contracts';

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
it('shows startup while resolving and navigates to the live address returned by the helper', async () => {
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
    { workspaceId: 'canvas', codeProject: { id: 'app', name: 'Storefront' } },
  )!;
  const navigate = vi.spyOn(request, 'navigate');
  render(
    <ProjectBrowserPreview request={request}>
      {(startup) => startup ?? <p>Live preview ready</p>}
    </ProjectBrowserPreview>,
  );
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
      .entry({ id: 'app', name: 'Storefront', workspaceId: 'canvas' })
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
