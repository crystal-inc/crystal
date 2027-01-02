import { beforeEach, expect, it, vi } from 'vitest';
import type { AppUpdatePreferences } from '@repo/product/platform';
import type { EventCallback, UnlistenFn } from '@tauri-apps/api/event';
import { createAppUpdatesHost } from '../../src/host/appUpdates';

const bridge = vi.hoisted(() => ({
  invoke:
    vi.fn<(command: string) => Promise<string | AppUpdatePreferences | null>>(),
  listen:
    vi.fn<
      (
        event: string,
        callback: EventCallback<string | AppUpdatePreferences | null>,
      ) => Promise<UnlistenFn>
    >(),
  unlisten: vi.fn(),
}));
vi.mock('../../src/host/invokeCommand', () => ({ invoke: bridge.invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen: bridge.listen }));

beforeEach(() => {
  vi.resetAllMocks();
  bridge.listen.mockResolvedValue(bridge.unlisten);
});

const ready = (payload: string | null) =>
  bridge.listen.mock.lastCall?.[1]({
    event: 'crystal://app-update-ready',
    id: 1,
    payload,
  });

it('reports a pending update and follows changes and withdrawals', async () => {
  bridge.invoke.mockResolvedValue('0.1.2');
  const versions: (string | null)[] = [];
  const stop = await createAppUpdatesHost().subscribeReady((version) =>
    versions.push(version),
  );
  ready('0.1.3');
  ready(null);
  expect(versions).toEqual(['0.1.2', '0.1.3', null]);
  stop();
  expect(bridge.unlisten).toHaveBeenCalledOnce();
});

it('cannot resurrect a withdrawn update from a late snapshot', async () => {
  bridge.invoke.mockImplementation(async () => {
    ready(null);
    return '0.1.2';
  });
  const listener = vi.fn();
  const stop = await createAppUpdatesHost().subscribeReady(listener);
  expect(listener).toHaveBeenCalledExactlyOnceWith(null);
  stop();
});

it('reads the running version, switches channels and receives compatibility changes', async () => {
  const current: AppUpdatePreferences = {
    channel: 'nightly',
    version: '1.0.20-nightly.20270102.1',
    waitingForStable: false,
  };
  const saved = { ...current, channel: 'stable' } as const;
  const waiting = { ...saved, waitingForStable: true };
  bridge.invoke.mockResolvedValueOnce(current).mockResolvedValueOnce(saved);
  const listener = vi.fn();
  const host = createAppUpdatesHost();
  const stop = await host.subscribePreferences(listener);
  expect(bridge.invoke).toHaveBeenCalledWith('app_update_preferences');
  expect(listener).toHaveBeenCalledExactlyOnceWith(current);
  await expect(host.setChannel('stable')).resolves.toEqual(saved);
  expect(bridge.invoke).toHaveBeenCalledWith('app_update_set_channel', {
    channel: 'stable',
  });
  const event = 'crystal://app-update-preferences';
  expect(bridge.listen).toHaveBeenCalledWith(event, expect.any(Function));
  bridge.listen.mock.lastCall?.[1]({ event, id: 1, payload: waiting });
  expect(listener).toHaveBeenLastCalledWith(waiting);
  stop();
  expect(bridge.unlisten).toHaveBeenCalledOnce();
});

it('offers no channel selection when the shell has no preferences', async () => {
  bridge.invoke.mockResolvedValue(null);
  const listener = vi.fn();
  const stop = await createAppUpdatesHost().subscribePreferences(listener);
  expect(listener).not.toHaveBeenCalled();
  stop();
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

it('keeps listening for withdrawals if a live event arrived before a failed snapshot', async () => {
  bridge.invoke.mockImplementation(async () => {
    ready('1.0.20');
    throw new Error('snapshot unavailable');
  });
  const listener = vi.fn();
  const stop = await createAppUpdatesHost().subscribeReady(listener);
  expect(bridge.unlisten).not.toHaveBeenCalled();
  ready(null);
  expect(listener.mock.calls).toEqual([['1.0.20'], [null]]);
  stop();
  expect(bridge.unlisten).toHaveBeenCalledOnce();
});

it('keeps a compatibility event ahead of an older initial preferences reply', async () => {
  const snapshot = {
    channel: 'stable',
    version: '1.0.20-nightly.20270102.1',
    waitingForStable: false,
  } as const;
  const waiting = { ...snapshot, waitingForStable: true };
  bridge.invoke.mockImplementation(async () => {
    bridge.listen.mock.lastCall?.[1]({
      event: 'crystal://app-update-preferences',
      id: 1,
      payload: waiting,
    });
    return snapshot;
  });
  const listener = vi.fn();
  const stop = await createAppUpdatesHost().subscribePreferences(listener);
  expect(listener).toHaveBeenCalledExactlyOnceWith(waiting);
  stop();
});
