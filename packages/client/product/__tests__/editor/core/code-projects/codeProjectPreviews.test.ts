import { afterEach, expect, it, vi } from 'vitest';
import { createCodeProjectPreviews } from '@/features/editor/core/code-projects/codeProjectPreviews';
import type {
  CodeProject,
  CodeProjectLocalInput,
  CodeProjectPreviewState,
} from '@repo/api-contracts';

const ref = { id: 'app', name: 'My app', workspaceId: 'canvas' };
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
  let configured = true;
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
        ...(configured ? { preview: { command: 'npm run dev' } } : {}),
        runtime,
      };
      return { project };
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
      configured = value;
    },
  };
}
afterEach(() => vi.useRealTimers());

it('starts once for two tabs, discovers the live address and never restarts a process the agent stopped', async () => {
  vi.useFakeTimers();
  const f = fixture();
  const releaseA = f.entry.acquire(),
    releaseB = f.entry.acquire();
  await vi.advanceTimersByTimeAsync(0);
  expect(f.commands.filter((x) => x.action === 'start_preview')).toHaveLength(
    1,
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
    1,
  );
  releaseA();
  releaseB();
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
  expect(actions).toEqual(['get']);
  expect(entry.getSnapshot().runtime.phase).toBe('idle');
});

it('adopts the attempt opened by the public tool without retrying a fast failure', async () => {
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
  release();
  f.client.dispose();
});

it('starts a stopped preview only when its existing tab is explicitly opened again', async () => {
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
  ).toHaveLength(1);
  f.entry.open();
  await vi.advanceTimersByTimeAsync(0);
  expect(
    f.commands.filter((input) => input.action === 'start_preview'),
  ).toHaveLength(2);
  release();
  f.client.dispose();
});
