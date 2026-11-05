import { WorkspaceTesting } from '@repo/workspace/testing';
import type { AgentSessionModelOption } from '@repo/api-contracts';
import { afterEach, expect, it, vi } from 'vitest';
import { createBrowserContent } from '@/features/editor/core/browser/browserContent';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import type { CodePreviewSnapshot } from '@/features/editor/core/code-projects/codeProjectPreviews';
import { startProjectPreviewRecovery } from '@/features/editor/core/code-projects/startProjectPreviewRecovery';
import type { EditorPane } from '@/features/editor/core/workspace/EditorSpaceContext';
import type { WorkSpaceValue } from '@/features/editor/templates/primary/WorkSpaceContext';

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
  recoverySessionId: null,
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
  const startChat = vi.fn<WorkSpaceValue['startChat']>(
    (_content, _model, settle) => {
      settle?.('recovery-chat');
      return true;
    },
  );
  return {
    doc,
    editor,
    startChat,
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
  expect(result).toBe('recovery-chat');
  expect(deps.startChat).toHaveBeenCalledOnce();
  const [content, modelId] = deps.startChat.mock.calls[0]!;
  expect(modelId).toBe(local.id);
  const [message, data] = content.split('\n\n');
  expect(message).toBe(
    'Start the preview for code project "Studio website" (project). Diagnose the startup failure below, fix the cause, and update the saved preview configuration if needed.',
  );
  expect(JSON.parse(data!)).toEqual({
    projectId: 'project',
    workspaceId: 'workspace',
    directory: '/projects/studio',
    command: 'npm run dev',
    error: 'Port unavailable',
    logs: 'x'.repeat(8000),
  });
});
it('does not fall back to hosted execution when no local model is available', async () => {
  const deps = await fixture();
  const result = await startProjectPreviewRecovery(
    { ...deps, models: [hosted, { ...local, availability: 'unavailable' }] },
    ref,
    snapshot,
    new AbortController().signal,
  );
  expect(result).toBeNull();
  expect(deps.startChat).not.toHaveBeenCalled();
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
    expect(await pending).toBeNull();
    expect(deps.startChat).not.toHaveBeenCalled();
  },
);

it('distinguishes a failed chat submission from temporarily unavailable admission', async () => {
  const deps = await fixture();
  deps.startChat.mockImplementation((_content, _model, settle) => {
    settle?.(null);
    return true;
  });
  await expect(
    startProjectPreviewRecovery(
      deps,
      ref,
      snapshot,
      new AbortController().signal,
    ),
  ).rejects.toThrow('Preview recovery could not start.');
  expect(deps.startChat).toHaveBeenCalledOnce();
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
  ).toBe('recovery-chat');
  expect(deps.startChat).toHaveBeenCalledOnce();
});
