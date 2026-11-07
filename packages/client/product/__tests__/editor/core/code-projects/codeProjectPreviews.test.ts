import { afterEach, expect, it, vi } from 'vitest';
import {
  createCodeProjectPreviews,
  type PreviewRecoveryStart,
} from '@/features/editor/core/code-projects/codeProjectPreviews';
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
  const recover = vi.fn(async () => true);
  f.client.bindRecovery(ref.workspaceId, { start: recover });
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
  expect(recover).not.toHaveBeenCalled();
  releaseA();
  releaseB();
  f.client.dispose();
});

it('leaves a tool-opened failure with its agent and permits a later manual retry', async () => {
  vi.useFakeTimers();
  const f = fixture();
  const recover = vi.fn(async () => true);
  f.client.bindRecovery(ref.workspaceId, { start: recover });
  const failed = {
    ...idle(),
    phase: 'failed' as const,
    attemptId: 'agent-attempt',
    error: 'Command failed',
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
  await vi.advanceTimersByTimeAsync(1400);
  expect(recover).not.toHaveBeenCalled();
  await f.entry.retry();
  await vi.advanceTimersByTimeAsync(0);
  f.setRuntime({ ...failed, attemptId: 'manual-attempt' });
  await vi.advanceTimersByTimeAsync(1400);
  expect(recover).toHaveBeenCalledOnce();
  release();
  f.client.dispose();
});

it('keeps a slow start pending and cancellation does not request agent recovery', async () => {
  vi.useFakeTimers();
  const f = fixture();
  const recover = vi.fn(async () => true);
  f.client.bindRecovery(ref.workspaceId, { start: recover });
  const release = f.entry.acquire();
  await vi.advanceTimersByTimeAsync(90_000);
  expect(f.entry.getSnapshot().runtime.phase).toBe('starting');
  await f.entry.cancel();
  expect(f.entry.getSnapshot().runtime.phase).toBe('stopped');
  expect(recover).not.toHaveBeenCalled();
  release();
  f.client.dispose();
});

it.each(['cancel', 'retry', 'replacement'] as const)(
  'does not submit delayed recovery after %s invalidates the failed attempt',
  async (change) => {
    vi.useFakeTimers();
    const f = fixture();
    f.setConfigured(false);
    let ready!: () => void;
    const readiness = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const submitted: string[] = [];
    const signals: AbortSignal[] = [];
    f.client.bindRecovery(ref.workspaceId, {
      async start(_ref, snapshot, signal) {
        signals.push(signal);
        await readiness;
        if (signal.aborted) return false;
        submitted.push(snapshot.runtime.attemptId!);
        return true;
      },
    });
    const release = f.entry.acquire();
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(f.entry.getSnapshot().recovery).toBe('pending');
      expect(signals).toHaveLength(1);
      if (change === 'cancel') await f.entry.cancel();
      else {
        f.setConfigured(true);
        if (change === 'retry') await f.entry.retry();
        f.setRuntime({
          ...idle(),
          phase: 'ready',
          attemptId: 'new-attempt',
          url: 'http://localhost:54321',
        });
      }
      await vi.advanceTimersByTimeAsync(700);
      ready();
      await vi.advanceTimersByTimeAsync(0);
      expect(submitted).toEqual([]);
      expect(signals[0]!.aborted).toBe(true);
      expect(f.entry.getSnapshot()).toMatchObject({
        recovery: undefined,
      });
    } finally {
      release();
      f.client.dispose();
    }
  },
);

it.each(['resolve', 'reject'] as const)(
  'ignores an obsolete recovery %s without consuming or overwriting the new recovery',
  async (settlement) => {
    vi.useFakeTimers();
    const f = fixture();
    f.setConfigured(false);
    const pending: {
      signal: AbortSignal;
      resolve(ran: boolean): void;
      reject(error: Error): void;
    }[] = [];
    f.client.bindRecovery(ref.workspaceId, {
      start: (_ref, _snapshot, signal) =>
        new Promise<boolean>((resolve, reject) => {
          pending.push({ signal, resolve, reject });
        }),
    });
    const release = f.entry.acquire();
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(pending).toHaveLength(1);
      await f.entry.retry();
      await vi.advanceTimersByTimeAsync(0);
      expect(pending).toHaveLength(2);
      expect(pending[0]!.signal.aborted).toBe(true);
      expect(pending[1]!.signal.aborted).toBe(false);
      if (settlement === 'resolve') pending[0]!.resolve(true);
      else pending[0]!.reject(new Error('Obsolete failure'));
      await vi.advanceTimersByTimeAsync(0);
      expect(f.entry.getSnapshot()).toMatchObject({
        recovery: 'pending',
      });
      pending[1]!.resolve(true);
      await vi.advanceTimersByTimeAsync(2100);
      expect(f.entry.getSnapshot()).toMatchObject({
        recovery: 'waiting',
      });
      expect(pending).toHaveLength(2);
    } finally {
      release();
      f.client.dispose();
    }
  },
);

it('runs one setup task and follows the replacement runtime reported by the agent', async () => {
  vi.useFakeTimers();
  const f = fixture();
  f.setConfigured(false);
  let finish!: (ran: boolean) => void;
  const recover = vi.fn<PreviewRecoveryStart>(
    (_ref, _snapshot, _signal, onStarted) => {
      onStarted();
      return new Promise<boolean>((resolve) => {
        finish = resolve;
      });
    },
  );
  f.client.bindRecovery(ref.workspaceId, { start: recover });
  const release = f.entry.acquire();
  await vi.advanceTimersByTimeAsync(0);
  expect(f.entry.getSnapshot().runtime.phase).toBe('failed');
  await vi.advanceTimersByTimeAsync(3500);
  expect(f.entry.getSnapshot().runtime.phase).toBe('failed');
  expect(recover).toHaveBeenCalledTimes(1);
  expect(f.entry.getSnapshot().recovery).toBe('running');
  f.setRuntime({
    ...idle(),
    phase: 'ready',
    url: 'http://localhost:54444',
    attemptId: 'agent-attempt',
    pid: 456,
    processGroupId: 456,
    logFile: '/local/agent.log',
  });
  await vi.advanceTimersByTimeAsync(700);
  expect(f.entry.getSnapshot().runtime.url).toBe('http://localhost:54444');
  finish(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(f.commands.filter((x) => x.action === 'start_preview')).toHaveLength(
    0,
  );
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
  expect(actions).toEqual(['get']);
  expect(entry.getSnapshot().runtime.phase).toBe('idle');
});

it('defers recovery until the preview is eligible without consuming its one background task or flickering pending', async () => {
  vi.useFakeTimers();
  const f = fixture();
  f.setConfigured(false);
  let eligible = false;
  const recover = vi.fn<PreviewRecoveryStart>(
    async (_ref, _snapshot, signal, onStarted) => {
      if (!eligible) return false;
      onStarted();
      return new Promise<boolean>((resolve) => {
        signal.addEventListener('abort', () => resolve(false), { once: true });
      });
    },
  );
  const recoveryStates: (string | undefined)[] = [];
  const unsubscribe = f.entry.subscribe(() =>
    recoveryStates.push(f.entry.getSnapshot().recovery),
  );
  f.client.bindRecovery(ref.workspaceId, { start: recover });
  const release = f.entry.acquire();
  await vi.advanceTimersByTimeAsync(2100);
  expect(f.entry.getSnapshot().recovery).toBe('unavailable');
  expect(recover.mock.calls.length).toBeGreaterThan(1);
  expect(recoveryStates.filter((state) => state === 'pending')).toHaveLength(1);
  eligible = true;
  await vi.advanceTimersByTimeAsync(700);
  expect(f.entry.getSnapshot()).toMatchObject({
    recovery: 'running',
  });
  const admittedCalls = recover.mock.calls.length;
  await vi.advanceTimersByTimeAsync(2100);
  expect(recover).toHaveBeenCalledTimes(admittedCalls);
  unsubscribe();
  release();
  f.client.dispose();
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
  const release = entry.acquire();
  const cancelling = entry.cancel();
  expect(entry.getSnapshot().runtime.phase).toBe('stopped');
  expect(firstSignal?.aborted).toBe(true);
  expect(commands.map((input) => input.action)).toEqual([
    'get',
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
  expect(commands.map((input) => input.action)).toEqual(['get', 'get']);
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
  expect(commands.map((input) => input.action)).toEqual(['get', 'get']);
  finishSecond({ project });
  await vi.advanceTimersByTimeAsync(0);
  expect(commands.map((input) => input.action)).toEqual([
    'get',
    'get',
    'start_preview',
  ]);
  expect(entry.getSnapshot().runtime).toMatchObject({
    phase: 'starting',
    attemptId: 'retry',
  });
  release();
  client.dispose();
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
  const recover = vi.fn(async () => true);
  f.client.bindRecovery(ref.workspaceId, { start: recover });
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
  expect(recover).not.toHaveBeenCalled();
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
