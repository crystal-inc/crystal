import { WorkspaceTesting } from '@repo/workspace/testing';
import type { AgentSessionModelOption } from '@repo/api-contracts';
import { afterEach, expect, it, vi } from 'vitest';
import { createBrowserContent } from '@/features/editor/core/browser/browserContent';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import {
  PreviewTaskCancellation,
  type CodePreviewSnapshot,
} from '@/features/editor/core/code-projects/codeProjectPreviews';
import {
  runProjectPreviewTask,
  startProjectPreviewRecovery,
} from '@/features/editor/core/code-projects/startProjectPreviewRecovery';
import { createFakeAgentSessionService } from '@test/features/agent/_fakeAgentSessionService';
import type { EditorPane } from '@/features/editor/core/workspace/EditorSpaceContext';

const local: AgentSessionModelOption = {
  id: 'device:codex',
  displayName: 'Codex',
  executionLocation: 'device',
  availability: 'available',
  vision: false,
};
const hosted: AgentSessionModelOption = {
  ...local,
  id: 'crystal:model',
  executionLocation: 'crystal',
};
const ref = { id: 'project', name: 'Studio website', workspaceId: 'workspace' };
const snapshot: CodePreviewSnapshot = {
  project: {
    id: ref.id,
    name: ref.name,
    workspaceId: ref.workspaceId,
    directory: '/projects/studio',
    status: 'ready',
    preview: { command: 'npm run dev' },
  },
  runtime: {
    phase: 'failed',
    attemptId: 'attempt',
    url: null,
    step: null,
    error: 'Port unavailable',
    logs: 'x'.repeat(9000),
    pid: null,
    processGroupId: null,
    logFile: null,
  },
  recovery: 'pending',
};
const docs: Awaited<ReturnType<typeof WorkspaceTesting.open>>[] = [];
afterEach(async () => {
  setCurrentDoc(null);
  await Promise.all(docs.splice(0).map((doc) => doc.destroy()));
});
async function fixture() {
  const doc = await WorkspaceTesting.open({ workspaceId: ref.workspaceId });
  docs.push(doc);
  setCurrentDoc(doc);
  const tab = createBrowserContent(
    {
      create() {
        throw new Error('Guest should not open');
      },
      async openExternal() {},
    },
    () => null,
    null,
    { viewId: 'preview', workspaceId: ref.workspaceId, codeProject: ref },
  );
  if (!tab) throw new Error('Expected browser tab');
  let anchor = 'page:workspace:main';
  let hidden = false;
  let presented = false;
  const editor = {
    getAnchor: () => anchor,
    getPanes: (): EditorPane[] =>
      presented
        ? []
        : [
            {
              id: 'side',
              tabs: [tab],
              activeViewId: 'preview',
              hidden,
              anchor: 'page:workspace:main',
            },
          ],
    getMaximizedPaneId: () => null,
    getVisibleContents: () =>
      !hidden && anchor === 'page:workspace:main' ? [tab] : [],
  };
  const runTask = vi.fn<
    (
      content: string,
      model: AgentSessionModelOption,
      signal: AbortSignal,
    ) => Promise<void>
  >(async () => {});
  return {
    doc,
    editor,
    runTask,
    models: [hosted, local],
    presentCodePreview: () => {
      presented = true;
    },
    navigate: () => {
      anchor = 'page:another:main';
    },
    hide: () => {
      hidden = true;
    },
  };
}
it('submits the approved project-specific message to an available device model', async () => {
  const deps = await fixture();
  const result = await startProjectPreviewRecovery(
    deps,
    ref,
    snapshot,
    new AbortController().signal,
  );
  expect(result).toBe(true);
  expect(deps.runTask).toHaveBeenCalledOnce();
  const [content, model] = deps.runTask.mock.calls[0]!;
  expect(model).toBe(local);
  const [message, data] = content.split('\n\n');
  expect(message).toContain(
    'Start the preview for the project(s) the user just connected.',
  );
  expect(message).toContain(
    'code_project set_preview_command, then open it with code_project open_preview',
  );
  expect(JSON.parse(data!)).toEqual([
    {
      projectId: 'project',
      workspaceId: 'workspace',
      directory: '/projects/studio',
      command: 'npm run dev',
    },
  ]);
});
it('does not fall back to hosted execution when no local model is available', async () => {
  const deps = await fixture();
  const result = await startProjectPreviewRecovery(
    { ...deps, models: [hosted, { ...local, availability: 'unavailable' }] },
    ref,
    snapshot,
    new AbortController().signal,
  );
  expect(result).toBe(false);
  expect(deps.runTask).not.toHaveBeenCalled();
});
it.each(['navigation', 'account abort', 'hidden tab'] as const)(
  'does not send after %s while document readiness is pending',
  async (change) => {
    const deps = await fixture();
    let release!: () => void;
    const controller = new AbortController();
    const pending = startProjectPreviewRecovery(
      {
        ...deps,
        waitForReady: () =>
          new Promise<void>((resolve) => {
            release = resolve;
          }),
      },
      ref,
      snapshot,
      controller.signal,
    );
    await Promise.resolve();
    if (change === 'navigation') deps.navigate();
    if (change === 'hidden tab') deps.hide();
    if (change === 'account abort') controller.abort();
    release();
    expect(await pending).toBe(false);
    expect(deps.runTask).not.toHaveBeenCalled();
  },
);

it('distinguishes a failed background task from temporarily unavailable admission', async () => {
  const deps = await fixture();
  deps.runTask.mockRejectedValue(new Error('Could not start preview task.'));
  await expect(
    startProjectPreviewRecovery(
      deps,
      ref,
      snapshot,
      new AbortController().signal,
    ),
  ).rejects.toThrow('Could not start preview task.');
  expect(deps.runTask).toHaveBeenCalledOnce();
});

it('recovers the visible Code preview even when it is outside the saved Design panes', async () => {
  const deps = await fixture();
  deps.presentCodePreview();
  expect(deps.editor.getPanes()).toEqual([]);
  expect(
    await startProjectPreviewRecovery(
      deps,
      ref,
      snapshot,
      new AbortController().signal,
    ),
  ).toBe(true);
  expect(deps.runTask).toHaveBeenCalledOnce();
});

it('runs recovery through the visible task owner and does not cancel it when the preview is closed', async () => {
  const fake = createFakeAgentSessionService();
  const startTask = vi.fn(async () => ({
    sessionId: 'visible-task',
    turnId: 'preview-turn',
  }));
  const controller = new AbortController();
  const pending = runProjectPreviewTask(
    fake.service,
    local,
    'Start preview',
    controller.signal,
    startTask,
  );
  await vi.waitFor(() => expect(startTask).toHaveBeenCalledOnce());
  expect(startTask).toHaveBeenCalledWith(
    'Start preview',
    local.id,
    controller.signal,
    'hidden',
  );
  controller.abort();
  await pending;
  expect(fake.service.cancelTurn).not.toHaveBeenCalled();
  expect(fake.service.createSession).not.toHaveBeenCalled();
});

it('preserves explicit user cancellation of the setup task', async () => {
  const fake = createFakeAgentSessionService();
  const controller = new AbortController();
  const subscribe = vi.spyOn(fake.service.timelines, 'subscribe');
  const pending = runProjectPreviewTask(
    fake.service,
    local,
    'Start preview',
    controller.signal,
    async () => ({ sessionId: 'visible-task', turnId: 'preview-turn' }),
  );
  await vi.waitFor(() => expect(subscribe).toHaveBeenCalled());
  controller.abort(new PreviewTaskCancellation());
  await pending;
  expect(fake.service.cancelTurn).toHaveBeenCalledExactlyOnceWith(
    'preview-turn',
  );
});

it('cancels an explicitly stopped task even if submission settles after cancellation', async () => {
  const fake = createFakeAgentSessionService();
  const controller = new AbortController();
  const pending = runProjectPreviewTask(
    fake.service,
    local,
    'Start preview',
    controller.signal,
    async () => {
      controller.abort(new PreviewTaskCancellation());
      return { sessionId: 'visible-task', turnId: 'preview-turn' };
    },
  );
  await pending;
  expect(fake.service.cancelTurn).toHaveBeenCalledExactlyOnceWith(
    'preview-turn',
  );
});
