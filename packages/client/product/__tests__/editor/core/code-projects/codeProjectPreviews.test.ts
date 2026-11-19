import { sha256 } from '@repo/shared';
import { afterEach, expect, it, vi } from 'vitest';
import { createCodeProjectPreviews } from '@/features/editor/core/code-projects/codeProjectPreviews';
import type {
  CodeProject,
  CodeProjectLocalInput,
  CodeProjectPreviewState,
} from '@repo/api-contracts';

const ref = {
  id: 'app',
  name: 'My app',
  workspaceId: 'canvas',
  previewRecipe: sha256('npm run dev'),
};
const legacy = { id: ref.id, name: ref.name, workspaceId: ref.workspaceId };
const idle = (): CodeProjectPreviewState => ({
  phase: 'idle',
  attemptId: null,
  url: null,
  pid: null,
  processGroupId: null,
  logFile: null,
  step: null,
  error: null,
  logs: '',
});
function fixture() {
  let runtime = idle();
  let command: string | undefined = 'npm run dev';
  const commands: CodeProjectLocalInput[] = [];
  const client = createCodeProjectPreviews(
    async (_workspace, input, _operation, signal) => {
      signal?.throwIfAborted();
      commands.push(input);
      if (input.action === 'start_preview')
        runtime = { ...idle(), phase: 'starting', attemptId: 'attempt' };
      if (input.action === 'stop_preview')
        runtime = { ...runtime, phase: 'stopped' };
      const project: CodeProject = {
        ...ref,
        directory: '/local/project',
        status: 'ready',
        ...(command ? { preview: { command } } : {}),
        runtime,
      };
      return { project, activePreviewRecipe: ref.previewRecipe };
    },
  );
  const entry = client.entry(ref);
  return {
    client,
    entry,
    commands,
    setRuntime: (next: CodeProjectPreviewState) => {
      runtime = next;
    },
    setConfigured: (value: boolean) => {
      command = value ? 'npm run dev' : undefined;
    },
    setCommand: (value: string) => {
      command = value;
    },
  };
}
afterEach(() => vi.useRealTimers());

it('observes one live process from two tabs and never restarts a process the agent stopped', async () => {
  vi.useFakeTimers();
  const f = fixture();
  const releaseA = f.entry.acquire(),
    releaseB = f.entry.acquire();
  await vi.advanceTimersByTimeAsync(0);
  expect(f.commands.filter((x) => x.action === 'start_preview')).toHaveLength(
    0,
  );
  f.setRuntime({
    ...idle(),
    phase: 'ready',
    attemptId: 'attempt',
    url: 'http://localhost:51234',
    pid: 123,
    processGroupId: 123,
    logFile: '/local/log',
  });
  await vi.advanceTimersByTimeAsync(700);
  expect(f.entry.getSnapshot().runtime.url).toBe('http://localhost:51234');
  f.setRuntime({ ...idle(), phase: 'stopped', attemptId: 'attempt' });
  await vi.advanceTimersByTimeAsync(4000);
  expect(f.entry.getSnapshot().runtime.phase).toBe('stopped');
  expect(f.commands.filter((x) => x.action === 'start_preview')).toHaveLength(
    0,
  );
  releaseA();
  releaseB();
  f.client.dispose();
});

it('keeps a slow start pending until the user cancels it', async () => {
  vi.useFakeTimers();
  const f = fixture();
  const release = f.entry.acquire();
  await f.entry.retry();
  await vi.advanceTimersByTimeAsync(90_000);
  expect(f.entry.getSnapshot().runtime.phase).toBe('starting');
  await f.entry.cancel();
  expect(f.entry.getSnapshot().runtime.phase).toBe('stopped');
  release();
  f.client.dispose();
});

it('reports a missing startup command and observes a preview started separately', async () => {
  vi.useFakeTimers();
  const f = fixture();
  f.setConfigured(false);
  const release = f.entry.acquire();
  await vi.advanceTimersByTimeAsync(2100);
  expect(f.entry.getSnapshot().runtime).toMatchObject({
    phase: 'failed',
    error: 'No preview startup command has been saved for this project.',
  });
  expect(f.commands.every(({ action }) => action === 'preview_status')).toBe(
    true,
  );
  f.setRuntime({
    ...idle(),
    phase: 'ready',
    url: 'http://localhost:54444',
    attemptId: 'external-attempt',
  });
  await vi.advanceTimersByTimeAsync(700);
  expect(f.entry.getSnapshot().runtime.url).toBe('http://localhost:54444');
  release();
  f.client.dispose();
});

it('fences pending work when the account owner is disposed', async () => {
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const actions: string[] = [];
  const client = createCodeProjectPreviews(async (_workspace, input) => {
    actions.push(input.action);
    await gate;
    return {
      project: {
        ...ref,
        directory: '/local',
        status: 'ready',
        preview: { command: 'npm run dev' },
      },
    };
  });
  const entry = client.entry(ref);
  entry.acquire();
  client.dispose();
  finish();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  expect(actions).toEqual(['preview_status']);
  expect(entry.getSnapshot().runtime.phase).toBe('idle');
});

it('cancels a hung refresh immediately and ignores its late response even when the bridge ignores abort', async () => {
  vi.useFakeTimers();
  let finish!: (value: { project: CodeProject }) => void;
  const pending = new Promise<{ project: CodeProject }>((resolve) => {
    finish = resolve;
  });
  const project: CodeProject = {
    ...ref,
    directory: '/local',
    status: 'ready',
    preview: { command: 'npm run dev' },
    runtime: { ...idle(), phase: 'stopped' },
  };
  const commands: CodeProjectLocalInput[] = [];
  let firstSignal: AbortSignal | undefined;
  const client = createCodeProjectPreviews(
    async (_workspace, input, _operation, signal) => {
      commands.push(input);
      if (commands.length === 1) {
        firstSignal = signal;
        return pending;
      }
      return { project };
    },
  );
  const entry = client.entry(ref);
  entry.opened({
    ...project,
    runtime: { ...idle(), phase: 'starting', attemptId: 'cancellable' },
  });
  const release = entry.acquire();
  const cancelling = entry.cancel();
  expect(entry.getSnapshot().runtime.phase).toBe('stopped');
  expect(firstSignal?.aborted).toBe(true);
  expect(commands.at(1)).toMatchObject({
    expectedAttemptId: 'cancellable',
    expectedRecipe: ref.previewRecipe,
  });
  expect(commands.map((input) => input.action)).toEqual([
    'preview_status',
    'stop_preview',
  ]);
  await cancelling;
  finish({ project: { ...project, runtime: idle() } });
  await vi.advanceTimersByTimeAsync(0);
  expect(entry.getSnapshot().runtime.phase).toBe('stopped');
  expect(commands.some((input) => input.action === 'start_preview')).toBe(
    false,
  );
  release();
  client.dispose();
});

it('retries without waiting for stale work and keeps the new refresh owned until it settles', async () => {
  vi.useFakeTimers();
  let finishFirst!: (value: { project: CodeProject }) => void;
  let finishSecond!: (value: { project: CodeProject }) => void;
  const first = new Promise<{ project: CodeProject }>((resolve) => {
    finishFirst = resolve;
  });
  const second = new Promise<{ project: CodeProject }>((resolve) => {
    finishSecond = resolve;
  });
  const project: CodeProject = {
    ...ref,
    directory: '/local',
    status: 'ready',
    preview: { command: 'npm run dev' },
    runtime: idle(),
  };
  const commands: CodeProjectLocalInput[] = [];
  const client = createCodeProjectPreviews(async (_workspace, input) => {
    commands.push(input);
    if (commands.length === 1) return first;
    if (commands.length === 2) return second;
    return {
      project: {
        ...project,
        runtime: { ...idle(), phase: 'starting', attemptId: 'retry' },
      },
    };
  });
  const entry = client.entry(ref);
  const release = entry.acquire();
  void entry.retry();
  expect(commands.map((input) => input.action)).toEqual([
    'preview_status',
    'preview_status',
  ]);
  finishFirst({
    project: {
      ...project,
      runtime: { ...idle(), phase: 'ready', url: 'http://localhost:3001' },
    },
  });
  await vi.advanceTimersByTimeAsync(7000);
  expect(entry.getSnapshot().runtime).toMatchObject({
    phase: 'starting',
    url: null,
  });
  expect(commands.map((input) => input.action)).toEqual([
    'preview_status',
    'preview_status',
  ]);
  finishSecond({ project });
  await vi.advanceTimersByTimeAsync(0);
  expect(commands.map((input) => input.action)).toEqual([
    'preview_status',
    'preview_status',
    'start_preview',
  ]);
  expect(entry.getSnapshot().runtime).toMatchObject({
    phase: 'starting',
    attemptId: 'retry',
  });
  release();
  client.dispose();
});

it('shows the tool attempt failure until the user retries', async () => {
  vi.useFakeTimers();
  const f = fixture();
  const failed: CodeProjectPreviewState = {
    ...idle(),
    phase: 'failed',
    attemptId: 'public-open',
    error: 'Command not found',
  };
  f.setRuntime(failed);
  f.entry.opened({
    ...ref,
    directory: '/local/project',
    status: 'ready',
    preview: { command: 'npm run dev' },
    runtime: failed,
  });
  const release = f.entry.acquire();
  await vi.advanceTimersByTimeAsync(2100);
  expect(f.entry.getSnapshot().runtime.attemptId).toBe('public-open');
  expect(f.entry.getSnapshot().runtime.phase).toBe('failed');
  expect(
    f.commands.filter((input) => input.action === 'start_preview'),
  ).toHaveLength(0);
  await f.entry.retry();
  await vi.advanceTimersByTimeAsync(0);
  expect(f.entry.getSnapshot().runtime.phase).toBe('starting');
  expect(
    f.commands.filter((input) => input.action === 'start_preview'),
  ).toHaveLength(1);
  release();
  f.client.dispose();
});

it('starts a stopped preview only after an explicit restart request', async () => {
  vi.useFakeTimers();
  const f = fixture();
  const release = f.entry.acquire();
  await vi.advanceTimersByTimeAsync(0);
  f.setRuntime({
    ...idle(),
    phase: 'ready',
    attemptId: 'attempt',
    url: 'http://localhost:54321',
  });
  await vi.advanceTimersByTimeAsync(700);
  f.setRuntime({ ...idle(), phase: 'stopped', attemptId: 'attempt' });
  await vi.advanceTimersByTimeAsync(2000);
  expect(
    f.commands.filter((input) => input.action === 'start_preview'),
  ).toHaveLength(0);
  await f.entry.retry();
  await vi.advanceTimersByTimeAsync(0);
  expect(
    f.commands.filter((input) => input.action === 'start_preview'),
  ).toHaveLength(1);
  release();
  f.client.dispose();
});

it('starts a restored project preview only after the user requests the observed startup command', async () => {
  vi.useFakeTimers();
  const f = fixture();
  const entry = f.client.entry(legacy);
  entry.open();
  const release = entry.acquire();
  await vi.advanceTimersByTimeAsync(2100);
  expect(entry.getSnapshot()).toMatchObject({
    canStart: true,
    runtime: { phase: 'stopped' },
  });
  expect(f.commands.every((command) => command.action === 'get')).toBe(true);

  await entry.retry();
  await vi.advanceTimersByTimeAsync(0);
  expect(f.commands.filter(({ action }) => action === 'start_preview')).toEqual(
    [
      {
        action: 'start_preview',
        projectId: legacy.id,
        expectedRecipe: ref.previewRecipe,
      },
    ],
  );
  expect(entry.getSnapshot().runtime.phase).toBe('starting');
  release();
  f.client.dispose();
});

it('never starts a different recipe when the restored preview command changes before a click is handled', async () => {
  vi.useFakeTimers();
  const f = fixture();
  const entry = f.client.entry(legacy);
  const release = entry.acquire();
  await vi.advanceTimersByTimeAsync(0);
  expect(entry.getSnapshot().canStart).toBe(true);

  f.setCommand('npm run alternate');
  await entry.retry();
  await vi.advanceTimersByTimeAsync(0);
  expect(entry.getSnapshot().runtime).toMatchObject({
    phase: 'failed',
    error: 'The startup command for this preview tab has changed.',
  });
  expect(f.commands.some(({ action }) => action === 'start_preview')).toBe(
    false,
  );
  release();
  f.client.dispose();
});

it('never restarts a stopped adopted attempt or a restored project without a startup command', async () => {
  vi.useFakeTimers();
  const f = fixture();
  for (const [target, configured] of [
    [legacy, false],
    [{ ...legacy, previewAttemptId: 'adopted-a' }, true],
  ] as const) {
    const entry = f.client.entry(target);
    f.setConfigured(configured);
    f.setRuntime({ ...idle(), phase: 'stopped', attemptId: 'adopted-a' });
    const release = entry.acquire();
    await vi.advanceTimersByTimeAsync(0);
    expect(entry.getSnapshot().canStart).toBe(false);
    await entry.retry();
    await vi.advanceTimersByTimeAsync(0);
    release();
  }
  expect(f.commands.every((command) => command.action === 'get')).toBe(true);
  f.client.dispose();
});

it('does not display a same-recipe replacement that appeared before the card tab first observed its attempt', async () => {
  vi.useFakeTimers();
  const f = fixture();
  f.entry.expectReadyAttempt('card-attempt');
  f.setRuntime({
    ...idle(),
    phase: 'ready',
    attemptId: 'replacement-attempt',
    url: 'http://localhost:54444',
  });
  const release = f.entry.acquire();
  await vi.advanceTimersByTimeAsync(0);
  expect(f.entry.getSnapshot().runtime).toMatchObject({
    phase: 'failed',
    url: null,
  });
  expect(f.commands.every(({ action }) => action === 'preview_status')).toBe(
    true,
  );
  release();
  f.client.dispose();
});

it.each(['idle', 'stopped'] as const)(
  'keeps the card attempt guard through an initially %s observation',
  async (phase) => {
    vi.useFakeTimers();
    const f = fixture();
    f.entry.expectReadyAttempt('card-attempt');
    f.setRuntime({
      ...idle(),
      phase,
      attemptId: phase === 'stopped' ? 'card-attempt' : null,
    });
    const release = f.entry.acquire();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.entry.getSnapshot().runtime.phase).toBe('stopped');

    f.setRuntime({
      ...idle(),
      phase: 'ready',
      attemptId: 'replacement-attempt',
      url: 'http://localhost:54444',
    });
    await vi.advanceTimersByTimeAsync(700);
    expect(f.entry.getSnapshot().runtime).toMatchObject({
      phase: 'failed',
      url: null,
    });
    expect(f.commands.every(({ action }) => action === 'preview_status')).toBe(
      true,
    );
    release();
    f.client.dispose();
  },
);
