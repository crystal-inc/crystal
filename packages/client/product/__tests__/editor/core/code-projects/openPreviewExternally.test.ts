import { afterEach, expect, it, vi } from 'vitest';
import type {
  CodeProject,
  CodeProjectLocalInput,
  CodeProjectPreviewState,
} from '@repo/api-contracts';
import { createCodeProjectPreviews } from '@/features/editor/core/code-projects/codeProjectPreviews';
import {
  loopbackPreviewUrl,
  openPreviewExternally,
} from '@/features/editor/core/code-projects/openPreviewExternally';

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
    entry: previews.entry(ref),
    commands,
    setRuntime: (next: Partial<CodeProjectPreviewState>) => {
      runtime = { ...idle(), attemptId: 'attempt', ...next };
    },
  };
}
afterEach(() => vi.useRealTimers());

it('starts the preview and opens its address once it is ready', async () => {
  vi.useFakeTimers();
  const f = fixture();
  const openExternal = vi.fn(async (_url: string) => undefined);
  openPreviewExternally(f.entry, openExternal);
  f.entry.open();
  await vi.advanceTimersByTimeAsync(0);
  expect(f.commands.map((c) => c.action)).toContain('start_preview');
  expect(openExternal).not.toHaveBeenCalled();
  f.setRuntime({ phase: 'ready', url: 'http://localhost:51234' });
  await vi.advanceTimersByTimeAsync(700);
  expect(openExternal).toHaveBeenCalledExactlyOnceWith(
    'http://localhost:51234/',
  );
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
  f.setRuntime({ phase: 'failed', error: 'exit 1' });
  await vi.advanceTimersByTimeAsync(700);
  const polled = f.commands.length;
  f.setRuntime({ phase: 'ready', url: 'http://localhost:1' });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(f.commands).toHaveLength(polled);
  expect(openExternal).not.toHaveBeenCalled();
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
