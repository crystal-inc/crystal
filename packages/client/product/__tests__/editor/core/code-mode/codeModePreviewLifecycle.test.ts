import { expect, it, vi } from 'vitest';
import {
  createBrowserContent,
  type BrowserContentRequest,
} from '@/features/editor/core/browser/browserContent';
import { createCodeModeProject } from '@/features/editor/core/code-mode/codeModeProject';
import { createCodeModePreviewLifecycle } from '@/features/editor/core/code-mode/codeModePreviewLifecycle';
import type { BrowserHost, BrowserState } from '@/platform/BrowserHost';
import type { EditorPaneContent } from '@/features/editor/core/workspace/EditorSpaceContext';
import type {
  CodeProjectLocalInput,
  CodeProjectLocalResult,
} from '@repo/api-contracts';

const project = { id: 'pool-project', name: 'App', workspaceId: 'workspace' };
const state: BrowserState = {
  url: null,
  title: '',
  loading: false,
  canGoBack: false,
  canGoForward: false,
  error: null,
  errorUrl: null,
  notice: null,
  focused: false,
  profilePersistent: false,
  documentId: 0,
  picking: false,
  selection: null,
};
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function setup(permanent = false, failOpening = false) {
  let presentation: EditorPaneContent | null | undefined;
  let request!: BrowserContentRequest;
  const nativeClose = vi.fn(async () => {});
  let closing: Promise<void> | undefined;
  const host: BrowserHost = {
    openExternal: async () => {},
    create: () => ({
      readiness: Promise.resolve(),
      getSnapshot: () => state,
      subscribe: () => () => {},
      navigate: async () => {},
      back: async () => {},
      forward: async () => {},
      reload: async () => {},
      stop: async () => {},
      focus: async () => {},
      updateView: async () => {},
      close() {
        closing ??= nativeClose().catch((error: unknown) => {
          closing = undefined;
          throw error;
        });
        return closing;
      },
    }),
  };
  const content = createBrowserContent(
    host,
    (value) => {
      request = value;
      return null;
    },
    null,
    {
      codeProject: project,
      workspaceId: project.workspaceId,
    },
  )!;
  const lifecycle = createCodeModePreviewLifecycle({
    getVisibleContents: () => [],
    create: () => content,
    present: (value) => {
      presentation = value;
    },
    start: () => {
      if (failOpening) {
        request.start(() => {});
        throw new Error('Preview attached before open failed');
      }
    },
  });
  const execute = vi.fn(
    async (
      _workspace: string,
      input: CodeProjectLocalInput,
    ): Promise<CodeProjectLocalResult> => {
      if (input.action === 'reserve')
        return {
          reservation: {
            project: {
              ...project,
              directory: '/pool/project',
              status: 'ready',
            },
            leaseId: permanent ? null : input.leaseId,
          },
        };
      if (input.action === 'release')
        return { released: true, retained: false };
      throw new Error('Unexpected action');
    },
  );
  const owner = createCodeModeProject({
    workspaceId: project.workspaceId,
    execute,
    isCurrent: () => true,
    isVisible: () => true,
    assertCanEdit: () => {},
    openPreview: lifecycle.open,
    closePreview: lifecycle.close,
  });
  return {
    owner,
    getPresentation: () => presentation,
    execute,
    nativeClose,
    lifecycle,
    start: () => request.start(() => {}),
    remove: () => {
      content.close();
      presentation = undefined;
    },
  };
}
it('waits for a manually removed guest whose session mounted after synchronous capture', async () => {
  const { owner, execute, nativeClose, start, remove } = setup();
  await owner.ensure();
  start();
  const native = deferred();
  nativeClose.mockReturnValueOnce(native.promise);
  remove();
  const leaving = owner.leave();
  await vi.waitFor(() => expect(nativeClose).toHaveBeenCalledOnce());
  expect(execute.mock.calls.map((call) => call[1].action)).toEqual(['reserve']);
  native.resolve();
  await leaving;
  expect(execute.mock.calls.map((call) => call[1].action)).toEqual([
    'reserve',
    'release',
  ]);
  expect(nativeClose).toHaveBeenCalledOnce();
});
it('retains a failed native close after pane removal and retries it before a fresh entry', async () => {
  const { owner, execute, nativeClose, start } = setup();
  await owner.ensure();
  start();
  nativeClose.mockRejectedValueOnce(new Error('Native guest still open'));
  await owner.leave();
  expect(execute).toHaveBeenCalledOnce();
  const native = deferred();
  nativeClose.mockReturnValueOnce(native.promise);
  const entering = owner.ensure();
  await vi.waitFor(() => expect(nativeClose).toHaveBeenCalledTimes(2));
  expect(execute).toHaveBeenCalledOnce();
  native.resolve();
  await entering;
  expect(execute.mock.calls.map((call) => call[1].action)).toEqual([
    'reserve',
    'release',
    'reserve',
  ]);
});
it('hides but retains a Code-owned permanent guest until presentation disposal', async () => {
  const { owner, nativeClose, start, lifecycle, getPresentation } = setup(true);
  await owner.ensure();
  start();
  lifecycle.hide();
  await owner.leave();
  expect(getPresentation()).toBeUndefined();
  expect(nativeClose).not.toHaveBeenCalled();
  lifecycle.dispose();
  expect(nativeClose).toHaveBeenCalledOnce();
});

it('closes a guest attached before preview opening throws', async () => {
  const { owner, execute, nativeClose } = setup(false, true);
  await owner.ensure();
  expect(owner.getSnapshot().phase).toBe('failed');
  const native = deferred();
  nativeClose.mockReturnValueOnce(native.promise);
  const leaving = owner.leave();
  await vi.waitFor(() => expect(nativeClose).toHaveBeenCalledOnce());
  expect(execute).toHaveBeenCalledOnce();
  native.resolve();
  await leaving;
  expect(execute.mock.calls.map((call) => call[1].action)).toEqual([
    'reserve',
    'release',
  ]);
});

it('closes the Code-owned browser when a legacy project is disconnected', async () => {
  const { owner, execute, nativeClose, start, getPresentation } = setup(true);
  await owner.openExisting(project);
  start();

  await owner.discardProject(project);

  expect(nativeClose).toHaveBeenCalledOnce();
  expect(getPresentation()).toBeNull();
  expect(owner.getSnapshot().phase).toBe('idle');
  await owner.resumeExisting();
  expect(getPresentation()).toBeNull();
  expect(execute).not.toHaveBeenCalled();
});

it('presents a tool-started project without starting it again', () => {
  const { lifecycle, getPresentation } = setup(false, true);
  expect(lifecycle.open(project, false, true)).toBe(true);
  expect(getPresentation()?.adapter.browser?.codeProject).toMatchObject({
    id: project.id,
  });
});
