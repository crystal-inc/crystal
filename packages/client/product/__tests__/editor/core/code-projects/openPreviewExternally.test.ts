import { afterEach, expect, it, vi } from 'vitest';
import type {
  CodeProject,
  CodeProjectLocalInput,
  CodeProjectPreviewState,
} from '@repo/api-contracts';
import { createCodeProjectPreviews } from '@/features/editor/core/code-projects/codeProjectPreviews';
import {
  EXTERNAL_PREVIEW_START_TIMEOUT_MS,
  loopbackPreviewUrl,
  openLoopbackPreview,
  openPreviewExternally,
} from '@/features/editor/core/code-projects/openPreviewExternally';

const trace = vi.hoisted(() => vi.fn());
vi.mock('@repo/shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@repo/shared')>()),
  devTrace: trace,
}));
const traced = () =>
  trace.mock.calls.map(([event, details]) => ({
    event,
    ...(typeof details === 'function' ? details() : details),
  }));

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
  const commands: CodeProjectLocalInput[] = [];
  const previews = createCodeProjectPreviews(
    async (_workspace, input, _operation, signal) => {
      signal?.throwIfAborted();
      commands.push(input);
      if (input.action === 'start_preview')
        runtime = { ...idle(), phase: 'starting', attemptId: 'attempt' };
      const project: CodeProject = {
        ...ref,
        directory: '/local/project',
        status: 'ready',
        preview: { command: 'npm run dev' },
        runtime,
      };
      return { project };
    },
  );
  return {
    previews,
    entry: previews.entry(ref),
    commands,
    setRuntime: (next: Partial<CodeProjectPreviewState>) => {
      runtime = { ...idle(), attemptId: 'attempt', ...next };
    },
  };
}
afterEach(() => {
  vi.useRealTimers();
  trace.mockClear();
});

it('starts the preview and opens its address once it is ready', async () => {
  vi.useFakeTimers();
  const f = fixture();
  const openExternal = vi.fn(async (_url: string) => undefined);
  const outcome = openPreviewExternally(f.entry, openExternal);
  f.entry.open();
  await vi.advanceTimersByTimeAsync(0);
  expect(f.commands.map((c) => c.action)).toContain('start_preview');
  expect(openExternal).not.toHaveBeenCalled();
  f.setRuntime({ phase: 'ready', url: 'http://localhost:51234' });
  await vi.advanceTimersByTimeAsync(700);
  expect(openExternal).toHaveBeenCalledExactlyOnceWith(
    'http://localhost:51234/',
  );
  await expect(outcome).resolves.toEqual({
    ok: true,
    url: 'http://localhost:51234/',
  });
  // The lease ends with the opening: nothing keeps polling the helper.
  const polled = f.commands.length;
  await vi.advanceTimersByTimeAsync(10_000);
  expect(f.commands).toHaveLength(polled);
  expect(openExternal).toHaveBeenCalledOnce();
});

it('never opens an address outside this machine', async () => {
  vi.useFakeTimers();
  const f = fixture();
  const openExternal = vi.fn(async (_url: string) => undefined);
  f.setRuntime({ phase: 'ready', url: 'https://evil.example/' });
  openPreviewExternally(f.entry, openExternal);
  f.entry.open();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(openExternal).not.toHaveBeenCalled();
});

it('gives up without opening when the start fails', async () => {
  vi.useFakeTimers();
  const f = fixture();
  const openExternal = vi.fn(async (_url: string) => undefined);
  openPreviewExternally(f.entry, openExternal);
  f.entry.open();
  await vi.advanceTimersByTimeAsync(0);
  f.setRuntime({
    phase: 'failed',
    error: 'Start failed with token=test-token',
  });
  await vi.advanceTimersByTimeAsync(700);
  const polled = f.commands.length;
  f.setRuntime({ phase: 'ready', url: 'http://localhost:1' });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(f.commands).toHaveLength(polled);
  expect(openExternal).not.toHaveBeenCalled();
  expect(traced()).toEqual([
    {
      event: 'code-project.external-open.failed',
      projectId: 'app',
      workspaceId: 'canvas',
      reason: 'start-failed',
    },
  ]);
});

it('stops waiting for a start that never becomes ready', async () => {
  vi.useFakeTimers();
  const f = fixture();
  const openExternal = vi.fn(async (_url: string) => undefined);
  openPreviewExternally(f.entry, openExternal);
  f.entry.open();
  await vi.advanceTimersByTimeAsync(0);
  f.setRuntime({ phase: 'waiting', step: 'Waiting with token=test-token' });
  await vi.advanceTimersByTimeAsync(EXTERNAL_PREVIEW_START_TIMEOUT_MS);
  const polled = f.commands.length;
  f.setRuntime({ phase: 'ready', url: 'http://localhost:1' });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(f.commands).toHaveLength(polled);
  expect(openExternal).not.toHaveBeenCalled();
  expect(traced()).toEqual([
    {
      event: 'code-project.external-open.failed',
      projectId: 'app',
      workspaceId: 'canvas',
      reason: 'start-timeout',
    },
  ]);
});

it('answers at once, holding nothing, once the account is gone', async () => {
  const f = fixture();
  f.previews.dispose();
  const openExternal = vi.fn(async (_url: string) => undefined);
  await expect(openPreviewExternally(f.entry, openExternal)).resolves.toEqual({
    ok: false,
    reason: 'unavailable',
  });
  // No pending opening is left behind to join.
  await expect(openPreviewExternally(f.entry, openExternal)).resolves.toEqual({
    ok: false,
    reason: 'unavailable',
  });
});

it('ends a pending opening with the account, without a timeout trace', async () => {
  vi.useFakeTimers();
  const f = fixture();
  const openExternal = vi.fn(async (_url: string) => undefined);
  const outcome = openPreviewExternally(f.entry, openExternal);
  f.entry.open();
  await vi.advanceTimersByTimeAsync(0);
  f.previews.dispose();
  await expect(outcome).resolves.toEqual({ ok: false, reason: 'unavailable' });
  await vi.advanceTimersByTimeAsync(EXTERNAL_PREVIEW_START_TIMEOUT_MS * 2);
  expect(trace).not.toHaveBeenCalled();
  expect(openExternal).not.toHaveBeenCalled();
});

it('opens the browser once for requests made while one is pending', async () => {
  vi.useFakeTimers();
  const f = fixture();
  const openExternal = vi.fn(async (_url: string) => undefined);
  openPreviewExternally(f.entry, openExternal);
  f.entry.open();
  openPreviewExternally(f.entry, openExternal);
  f.entry.open();
  await vi.advanceTimersByTimeAsync(0);
  f.setRuntime({ phase: 'ready', url: 'http://localhost:51234' });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(openExternal).toHaveBeenCalledOnce();
  // Once settled, a later request opens again.
  const later = f.previews.entry(ref);
  openPreviewExternally(later, openExternal);
  later.open();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(openExternal).toHaveBeenCalledTimes(2);
});

it('stops the opening, releasing the preview, once its only caller withdraws', async () => {
  vi.useFakeTimers();
  const f = fixture();
  const openExternal = vi.fn(async (_url: string) => undefined);
  const controller = new AbortController();
  const outcome = openPreviewExternally(
    f.entry,
    openExternal,
    controller.signal,
  );
  f.entry.open();
  await vi.advanceTimersByTimeAsync(0);
  f.setRuntime({ phase: 'starting' });
  controller.abort();
  await expect(outcome).resolves.toEqual({ ok: false, reason: 'stopped' });
  await vi.advanceTimersByTimeAsync(700);
  const polled = f.commands.length;
  f.setRuntime({ phase: 'ready', url: 'http://localhost:51234' });
  await vi.advanceTimersByTimeAsync(EXTERNAL_PREVIEW_START_TIMEOUT_MS);
  expect(openExternal).not.toHaveBeenCalled();
  // The lease was released: nothing keeps polling the helper.
  expect(f.commands).toHaveLength(polled);
});

it('keeps opening for a caller that stays when another withdraws', async () => {
  vi.useFakeTimers();
  const f = fixture();
  const openExternal = vi.fn(async (_url: string) => undefined);
  const leaving = new AbortController();
  const staying = new AbortController();
  const left = openPreviewExternally(f.entry, openExternal, leaving.signal);
  f.entry.open();
  const stayed = openPreviewExternally(f.entry, openExternal, staying.signal);
  await vi.advanceTimersByTimeAsync(0);
  leaving.abort();
  await expect(left).resolves.toEqual({ ok: false, reason: 'stopped' });
  f.setRuntime({ phase: 'ready', url: 'http://localhost:51234' });
  await vi.advanceTimersByTimeAsync(700);
  expect(openExternal).toHaveBeenCalledExactlyOnceWith(
    'http://localhost:51234/',
  );
  await expect(stayed).resolves.toEqual({
    ok: true,
    url: 'http://localhost:51234/',
  });
});

it('answers a caller that already withdrew at once, holding nothing', async () => {
  vi.useFakeTimers();
  const f = fixture();
  const openExternal = vi.fn(async (_url: string) => undefined);
  await expect(
    openPreviewExternally(f.entry, openExternal, AbortSignal.abort()),
  ).resolves.toEqual({ ok: false, reason: 'stopped' });
  f.entry.open();
  await vi.advanceTimersByTimeAsync(0);
  f.setRuntime({ phase: 'ready', url: 'http://localhost:51234' });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(openExternal).not.toHaveBeenCalled();
});

it('records failure reasons without opener errors or refused addresses', async () => {
  const openExternal = vi.fn(async (_url: string) => {
    throw new Error('Opening was denied with token=test-token');
  });
  const opening = openLoopbackPreview('http://localhost:3000', openExternal);
  expect(
    openLoopbackPreview(
      'https://user:test-password@localhost:3000',
      openExternal,
    ),
  ).toBeNull();
  await expect(opening).resolves.toEqual({
    ok: false,
    reason: 'opener-rejected',
  });
  expect(openExternal).toHaveBeenCalledOnce();
  const context = {
    event: 'code-project.external-open.failed',
    projectId: null,
    workspaceId: null,
  };
  expect(traced()).toEqual([
    { ...context, reason: 'not-loopback' },
    { ...context, reason: 'opener-rejected' },
  ]);
});

it('resolves to opener-rejected when the system browser throws synchronously', async () => {
  const openExternal = vi.fn((_url: string) => {
    throw new Error('Browser is unavailable');
  });
  const opening = openLoopbackPreview('http://localhost:3000', openExternal);
  await expect(opening).resolves.toEqual({
    ok: false,
    reason: 'opener-rejected',
  });
});

it.each([
  ['http://localhost:5173/app', 'http://localhost:5173/app'],
  ['https://127.0.0.1:8443', 'https://127.0.0.1:8443/'],
  ['http://[::1]:3000', 'http://[::1]:3000/'],
  ['http://example.com', null],
  ['http://localhost.example.com', null],
  ['http://user:pass@localhost:3000', null],
  ['file:///etc/passwd', null],
  ['javascript:alert(1)', null],
  ['crystal-auth://callback', null],
  ['not a url', null],
])('loopbackPreviewUrl(%s)', (input, expected) => {
  expect(loopbackPreviewUrl(input)).toBe(expected);
});
