import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { invoke as tauriInvoke } from '@tauri-apps/api/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NATIVE_COMMANDS } from '@/features/observability/nativeCommands';
import { invoke, rejectedCommand } from '../../src/host/invokeCommand';

const shell = vi.fn<(...input: unknown[]) => Promise<unknown>>();
beforeEach(() => {
  shell.mockReset();
  vi.stubGlobal('window', { __TAURI_INTERNALS__: { invoke: shell } });
});
afterEach(() => vi.unstubAllGlobals());

it('names the command a rejection came from, and nothing else', async () => {
  const reason = { kind: 'storageFailure' };
  shell.mockRejectedValueOnce(reason);
  await expect(invoke('plugin_artifact_store_list')).rejects.toBe(reason);
  expect(rejectedCommand(reason)).toBe('plugin_artifact_store_list');
  expect(rejectedCommand({ kind: 'storageFailure' })).toBeUndefined();
  shell.mockResolvedValueOnce('fine');
  await invoke('host_platform');
  expect(rejectedCommand('fine')).toBeUndefined();
});

it('names the latest of two commands that rejected with the same text', async () => {
  shell.mockRejectedValue('no window');
  await invoke('resize_surface').catch(() => {});
  await invoke('sample_pixels').catch(() => {});
  expect(rejectedCommand('no window')).toBe('sample_pixels');
});

it('names no command for an empty reason, and forgets old rejections', async () => {
  shell.mockRejectedValueOnce(null).mockRejectedValueOnce('old');
  await invoke('host_platform').catch(() => {});
  expect(rejectedCommand(null)).toBeUndefined();
  await invoke('host_platform').catch(() => {});
  for (let index = 0; index < 16; index++) {
    shell.mockRejectedValueOnce(`newer ${index}`);
    await invoke('frame_commit').catch(() => {});
  }
  expect(rejectedCommand('old')).toBeUndefined();
});

it("passes the same input and settles on the same turn as Tauri's own invoke", async () => {
  const options = { headers: { id: '1' } };
  const body = new Uint8Array([1]);
  const turns = async (call: typeof tauriInvoke, rejects: boolean) => {
    let settle!: () => void;
    shell.mockImplementationOnce(
      () =>
        new Promise((resolve, reject) => {
          settle = rejects ? () => reject('refused') : () => resolve('done');
        }),
    );
    let settled = false;
    const mark = () => (settled = true);
    call('frame_commit', body, options).then(mark, mark);
    // The shell answers later, as it does over IPC.
    await new Promise((resolve) => setTimeout(resolve));
    settle();
    let count = 0;
    for (; !settled; count++) await Promise.resolve();
    return count;
  };
  expect(await turns(invoke, false)).toBe(await turns(tauriInvoke, false));
  expect(await turns(invoke, true)).toBe(await turns(tauriInvoke, true));
  shell.mockResolvedValueOnce(undefined);
  await invoke('host_platform');
  expect(shell.mock.calls).toEqual([
    ...Array(4).fill(['frame_commit', body, options]),
    ['host_platform', {}, undefined],
  ]);
});

it('leaves an unhandled rejection unhandled, once, and a handled one handled', async () => {
  const unhandled: unknown[] = [];
  const others = process.listeners('unhandledRejection');
  process.removeAllListeners('unhandledRejection');
  process.on('unhandledRejection', (reason) => unhandled.push(reason));
  try {
    shell.mockImplementation((command) => Promise.reject(`${command} refused`));
    void invoke('frame_commit');
    await invoke('sample_pixels').catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(unhandled).toEqual(['frame_commit refused']);
  } finally {
    process.removeAllListeners('unhandledRejection');
    for (const listener of others) process.on('unhandledRejection', listener);
  }
});

it('lists exactly the commands the shell registers', () => {
  const read = (path: string) =>
    readFileSync(join(process.cwd(), 'src-tauri', path), 'utf8');
  const source = read('src/lib.rs');
  const start = source.indexOf('generate_handler![');
  const lines = source
    .slice(start, source.indexOf('])', start))
    .split('\n')
    .slice(1)
    .map((line) => line.trim());
  const registered = lines
    .filter(
      (line, index) =>
        line.endsWith(',') && !lines[index - 1]?.includes('e2e-runtime'),
    )
    .map((line) => line.slice(0, -1).split('::').at(-1)!);
  const credentials = [
    ...read('plugins/tauri-plugin-crystal-credentials/build.rs').matchAll(
      /"(\w+)"/g,
    ),
  ].map(([, command]) => `plugin:crystal-credentials|${command}`);
  expect(registered.length).toBeGreaterThan(100);
  expect([...NATIVE_COMMANDS].sort()).toEqual(
    [...registered, ...credentials].sort(),
  );
});

it('is the only way the app calls a command', () => {
  const direct = globSync('src/**/*.{ts,tsx}').filter((path) =>
    /import \{[^}]*\binvoke\b[^}]*\} from '@tauri-apps\/api\/core'/.test(
      readFileSync(path, 'utf8'),
    ),
  );
  expect(direct).toEqual([]);
});
