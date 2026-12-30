import { beforeEach, expect, it, vi } from 'vitest';
import type { EventCallback, UnlistenFn } from '@tauri-apps/api/event';
import { createAppUpdatesHost } from '../../src/host/appUpdates';

const bridge = vi.hoisted(() => ({
  invoke: vi.fn<(command: string) => Promise<string | null>>(),
  listen:
    vi.fn<
      (event: string, callback: EventCallback<string>) => Promise<UnlistenFn>
    >(),
  unlisten: vi.fn(),
}));
vi.mock('../../src/host/invokeCommand', () => ({ invoke: bridge.invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen: bridge.listen }));

beforeEach(() => {
  vi.resetAllMocks();
  bridge.listen.mockResolvedValue(bridge.unlisten);
});

const ready = (payload: string) =>
  bridge.listen.mock.lastCall?.[1]({
    event: 'crystal://app-update-ready',
    id: 1,
    payload,
  });

it('reports an update completed before, during and after subscribing', async () => {
  bridge.invoke.mockImplementation(async () => {
    ready('0.1.2');
    return '0.1.2';
  });
  const versions: string[] = [];
  const stop = await createAppUpdatesHost().subscribeReady((version) =>
    versions.push(version),
  );
  ready('0.1.3');
  // Deduplicating a version is the presenter's job; the transport reports.
  expect(versions).toEqual(['0.1.2', '0.1.2', '0.1.3']);
  stop();
  expect(bridge.unlisten).toHaveBeenCalledOnce();
});

it('reports nothing when no update is waiting', async () => {
  bridge.invoke.mockResolvedValue(null);
  const listener = vi.fn();
  await createAppUpdatesHost().subscribeReady(listener);
  expect(listener).not.toHaveBeenCalled();
});

it('cleans up its event subscription when reading the snapshot fails', async () => {
  bridge.invoke.mockRejectedValue(new Error('bridge unavailable'));
  await expect(createAppUpdatesHost().subscribeReady(vi.fn())).rejects.toThrow(
    'bridge unavailable',
  );
  expect(bridge.unlisten).toHaveBeenCalledOnce();
});

it('restarts through the shell', async () => {
  bridge.invoke.mockResolvedValue(null);
  await createAppUpdatesHost().restart();
  expect(bridge.invoke).toHaveBeenCalledWith('app_update_restart');
});
