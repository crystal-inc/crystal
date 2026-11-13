import { afterEach, expect, it, vi } from 'vitest';
import type {
  CodeProjectLocalInput,
  CodeProjectLocalResult,
} from '@repo/api-contracts';
import { createCodeModeProject } from '@/features/editor/core/code-mode/codeModeProject';

const project = {
  id: 'app-1',
  name: 'App',
  directory: '/local/app',
  status: 'ready' as const,
  workspaceId: 'workspace-1',
};
const setup = (permanent = false) => {
  const execute = vi.fn(
    async (
      _workspace: string,
      input: CodeProjectLocalInput,
    ): Promise<CodeProjectLocalResult> => {
      if (input.action === 'reserve')
        return {
          reservation: { project, leaseId: permanent ? null : input.leaseId },
        };
      if (input.action === 'release')
        return { released: true, retained: false };
      if (input.action === 'get')
        return { project: { ...project, id: input.projectId } };
      throw new Error('Unexpected action');
    },
  );
  const openPreview = vi.fn(() => true);
  const closePreview = vi.fn(async () => {});
  const current = { visible: true, active: true };
  const owner = createCodeModeProject({
    workspaceId: 'workspace-1',
    execute,
    isCurrent: () => current.active,
    isVisible: () => current.visible,
    assertCanEdit: () => {},
    openPreview,
    closePreview,
  });
  return { owner, execute, current, openPreview, closePreview };
};
afterEach(() => vi.useRealTimers());
it('reserves a ready project through the shared helper and opens its canonical preview', async () => {
  const { owner, execute, openPreview } = setup();
  await owner.ensure();
  expect(execute.mock.calls.map((call) => call[1].action)).toEqual(['reserve']);
  expect(owner.getSnapshot().phase).toBe('opened');
  expect(openPreview).toHaveBeenCalledWith(
    {
      id: project.id,
      name: project.name,
      workspaceId: project.workspaceId,
    },
    true,
  );
});
it('joins concurrent entries and does not reserve again while already opened', async () => {
  const { owner, execute } = setup();
  await Promise.all([owner.ensure(), owner.ensure(), owner.ensure()]);
  await owner.ensure();
  expect(execute).toHaveBeenCalledOnce();
});
it('closes an ephemeral browser before returning its reservation', async () => {
  const { owner, execute, current, closePreview } = setup();
  const order: string[] = [];
  closePreview.mockImplementation(async () => {
    order.push('close');
  });
  await owner.ensure();
  execute.mockImplementationOnce(async () => {
    order.push('release');
    return { released: true, retained: false };
  });
  current.visible = false;
  await owner.leave();
  expect(order).toEqual(['close', 'release']);
  expect(execute.mock.calls[1]?.[1]).toMatchObject({
    action: 'release',
    projectId: project.id,
  });
  expect(owner.getSnapshot().phase).toBe('idle');
});
it('keeps an existing permanently owned preview when leaving Code', async () => {
  const { owner, execute, current, closePreview } = setup(true);
  await owner.ensure();
  current.visible = false;
  await owner.leave();
  expect(closePreview).not.toHaveBeenCalled();
  expect(execute).toHaveBeenCalledOnce();
});
it('polls preparation with one lease and never opens an incomplete project', async () => {
  vi.useFakeTimers();
  const { owner, execute, openPreview } = setup();
  execute.mockImplementationOnce(async (_workspace, input) => ({
    reservation: {
      project: null,
      leaseId: 'leaseId' in input ? input.leaseId : null,
    },
  }));
  const started = owner.ensure();
  await vi.advanceTimersByTimeAsync(0);
  expect(openPreview).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(500);
  await started;
  const requests = execute.mock.calls.map((call) => call[1]);
  expect(requests[0]).toEqual(requests[1]);
  expect(openPreview).toHaveBeenCalledOnce();
});
it('cancels preparation polling and releases even before a directory was returned', async () => {
  vi.useFakeTimers();
  const { owner, execute, current } = setup();
  execute.mockImplementationOnce(async (_workspace, input) => ({
    reservation: {
      project: null,
      leaseId: 'leaseId' in input ? input.leaseId : null,
    },
  }));
  const started = owner.ensure();
  await vi.advanceTimersByTimeAsync(0);
  current.visible = false;
  await owner.leave();
  await started;
  await vi.advanceTimersByTimeAsync(5000);
  expect(execute.mock.calls.map((call) => call[1].action)).toEqual([
    'reserve',
    'release',
  ]);
});
it('releases a late reservation without opening it and serializes immediate reentry', async () => {
  const { owner, execute, current, openPreview } = setup();
  let resolve!: (result: CodeProjectLocalResult) => void;
  execute.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const first = owner.ensure();
  await vi.waitFor(() => expect(resolve).toBeDefined());
  current.visible = false;
  const left = owner.leave();
  current.visible = true;
  const second = owner.ensure();
  const firstInput = execute.mock.calls[0]![1];
  resolve({
    reservation: {
      project,
      leaseId: 'leaseId' in firstInput ? firstInput.leaseId : null,
    },
  });
  await Promise.all([first, left, second]);
  expect(execute.mock.calls.map((call) => call[1].action)).toEqual([
    'reserve',
    'release',
    'reserve',
  ]);
  expect(execute.mock.calls[0]![1]).not.toEqual(execute.mock.calls[2]![1]);
  expect(openPreview).toHaveBeenCalledOnce();
});
it('releases a failed preparation before retrying with a fresh lease', async () => {
  const { owner, execute, openPreview } = setup();
  execute.mockRejectedValueOnce(new Error('preparation-failed'));
  await owner.ensure();
  expect(owner.getSnapshot().phase).toBe('failed');

  await owner.ensure();

  const [first, release, next] = execute.mock.calls.map((call) => call[1]);
  expect(first?.action).toBe('reserve');
  expect(release).toEqual({ ...first, action: 'release' });
  expect(next?.action).toBe('reserve');
  expect(next).not.toEqual(first);
  expect(owner.getSnapshot().phase).toBe('opened');
  expect(openPreview).toHaveBeenCalledOnce();
});
it('retries preview failure with the same reservation', async () => {
  const { owner, execute, openPreview } = setup();
  openPreview.mockImplementationOnce(() => {
    throw new Error('Preview unavailable');
  });
  await owner.ensure();
  expect(owner.getSnapshot().phase).toBe('failed');
  await owner.ensure();
  expect(execute).toHaveBeenCalledOnce();
  expect(owner.getSnapshot().phase).toBe('opened');
});
it('does not recycle if closing the guest fails', async () => {
  const { owner, execute, closePreview } = setup();
  await owner.ensure();
  closePreview.mockRejectedValueOnce(new Error('Browser still open'));
  await owner.leave();
  expect(execute).toHaveBeenCalledOnce();
});
it('disposal releases a reservation and prevents further work', async () => {
  const { owner, execute, openPreview } = setup();
  await owner.ensure();
  await owner.dispose();
  await owner.ensure();
  expect(execute.mock.calls.map((call) => call[1].action)).toEqual([
    'reserve',
    'release',
  ]);
  expect(openPreview).toHaveBeenCalledOnce();
});
it('cannot reserve after its document owner retires', async () => {
  const { owner, execute, current } = setup();
  current.active = false;
  await owner.ensure();
  expect(execute).not.toHaveBeenCalled();
});

it('presents a connected project without reserving or returning it to the pool', async () => {
  const { owner, execute, current, openPreview, closePreview } = setup();
  await owner.openExisting({
    id: 'connected',
    name: 'Connected',
    workspaceId: 'workspace-1',
  });
  expect(owner.getSnapshot().phase).toBe('opened');
  expect(openPreview).toHaveBeenCalledWith(
    { id: 'connected', name: 'Connected', workspaceId: 'workspace-1' },
    false,
  );
  current.visible = false;
  await owner.leave();
  expect(execute).not.toHaveBeenCalled();
  expect(closePreview).not.toHaveBeenCalled();
});

it('opens the main project when a folder is added during another connection', async () => {
  const { owner, execute, openPreview } = setup();
  const { status: _status, ...summary } = project;
  const main = {
    ...summary,
    id: 'main',
    name: 'Main',
    connected: true as const,
  };
  execute.mockResolvedValueOnce({ project });
  execute.mockResolvedValueOnce({ projects: [main, summary] });

  await owner.connectFolder('/projects/second');

  expect(openPreview).toHaveBeenCalledExactlyOnceWith(
    { id: main.id, name: main.name, workspaceId: 'workspace-1' },
    false,
  );
});

it('connects a chosen directory through code_project and retries the same operation', async () => {
  const { owner, execute, openPreview, current } = setup();
  execute.mockRejectedValueOnce(new Error('Directory unavailable'));
  await owner.connectFolder('/projects/my app');
  expect(owner.getSnapshot().phase).toBe('failed');
  execute.mockResolvedValueOnce({ project: { ...project, connected: true } });
  await owner.ensure();
  expect(execute.mock.calls.map((call) => call[1])).toEqual([
    { action: 'connect_folder', directory: '/projects/my app', add: true },
    { action: 'connect_folder', directory: '/projects/my app', add: true },
  ]);
  expect(owner.getSnapshot().phase).toBe('opened');
  expect(openPreview).toHaveBeenCalledWith(
    { id: project.id, name: project.name, workspaceId: 'workspace-1' },
    false,
  );
  current.visible = false;
  await owner.leave();
  current.visible = true;
  await owner.resumeExisting();
  expect(owner.getSnapshot().phase).toBe('opened');
  expect(execute).toHaveBeenCalledTimes(2);
});

it('does not open a connected directory after leaving Code', async () => {
  const { owner, execute, current, openPreview } = setup();
  let resolve!: (value: CodeProjectLocalResult) => void;
  execute.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const pending = owner.connectFolder('/projects/existing');
  await vi.waitFor(() => expect(resolve).toBeDefined());
  current.visible = false;
  const left = owner.leave();
  resolve({ project });
  await Promise.all([pending, left]);
  expect(openPreview).not.toHaveBeenCalled();
  expect(owner.getSnapshot().phase).toBe('idle');
  expect(execute).toHaveBeenCalledOnce();
});

it('resumes a connected project after Design return without a new reservation', async () => {
  const { owner, execute, current } = setup();
  await owner.openExisting({
    id: 'connected',
    name: 'Connected',
    workspaceId: 'workspace-1',
  });
  current.visible = false;
  await owner.leave();
  current.visible = true;
  await owner.resumeExisting();
  expect(owner.getSnapshot().phase).toBe('opened');
  expect(execute).not.toHaveBeenCalled();
});

it('leaves an untouched returned project idle on Code reentry', async () => {
  const { owner, execute, current } = setup();
  await owner.ensure();
  current.visible = false;
  await owner.leave();
  current.visible = true;
  await owner.resumeExisting();
  expect(owner.getSnapshot().phase).toBe('idle');
  expect(execute.mock.calls.map((call) => call[1].action)).toEqual([
    'reserve',
    'release',
  ]);
});

it('waits for a retained lease before resuming it without a new allocation', async () => {
  const { owner, execute, current, openPreview } = setup();
  await owner.ensure();
  let resolve!: (result: CodeProjectLocalResult) => void;
  execute.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  current.visible = false;
  const left = owner.leave();
  await vi.waitFor(() => expect(resolve).toBeDefined());
  current.visible = true;
  const resumed = owner.resumeExisting();
  resolve({ released: true, retained: true });
  await Promise.all([left, resumed]);
  expect(owner.getSnapshot().phase).toBe('opened');
  expect(execute.mock.calls.map((call) => call[1].action)).toEqual([
    'reserve',
    'release',
  ]);
  expect(openPreview).toHaveBeenLastCalledWith(
    { id: project.id, name: project.name, workspaceId: 'workspace-1' },
    false,
  );
});

it('swaps a visible preview when the catalogue connection changes and resets it on detach', async () => {
  const { owner, execute, closePreview, openPreview } = setup();
  const replacement = { ...project, id: 'new', name: 'New project' };

  await owner.syncConnected(project);
  await owner.syncConnected(replacement);
  expect(closePreview).toHaveBeenCalledWith(project);
  expect(openPreview).toHaveBeenLastCalledWith(replacement, false);

  await owner.syncConnected(null);
  expect(closePreview).toHaveBeenLastCalledWith(replacement);
  expect(owner.getSnapshot().phase).toBe('idle');
  await owner.resumeExisting();
  expect(openPreview).toHaveBeenCalledTimes(2);
  expect(execute.mock.calls.map((call) => call[1])).toEqual([
    { action: 'get', projectId: project.id },
    { action: 'get', projectId: replacement.id },
  ]);
});

it('lets a missing connected folder return to source selection without reserving a replacement', async () => {
  const { owner, execute, openPreview } = setup();
  execute.mockRejectedValueOnce(
    new Error('directory-unavailable: folder moved'),
  );
  await owner.syncConnected(project);
  expect(owner.getSnapshot()).toMatchObject({
    phase: 'failed',
    error: expect.stringContaining('folder moved'),
  });
  expect(openPreview).not.toHaveBeenCalled();

  await owner.chooseSource();
  await owner.resumeExisting();
  expect(owner.getSnapshot().phase).toBe('choosing-source');
  expect(execute.mock.calls.map((call) => call[1])).toEqual([
    { action: 'get', projectId: project.id },
  ]);

  await owner.leave();
  execute.mockResolvedValueOnce({ project });
  await owner.resumeExisting();
  expect(openPreview).toHaveBeenCalledExactlyOnceWith(project, false);
});
it('remembers a connection made in Design and opens it on Code reentry', async () => {
  const { owner, current, openPreview, execute } = setup();
  current.visible = false;
  await owner.syncConnected(project);
  expect(openPreview).not.toHaveBeenCalled();

  current.visible = true;
  await owner.resumeExisting();
  expect(openPreview).toHaveBeenCalledExactlyOnceWith(project, false);
  expect(execute.mock.calls.map((call) => call[1])).toEqual([
    { action: 'get', projectId: project.id },
  ]);
});
