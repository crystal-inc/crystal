import { beforeEach, expect, it, vi } from 'vitest';
import type { EventCallback, UnlistenFn } from '@tauri-apps/api/event';
import type { ToastOptions } from '@repo/ui-kit/feedback/notify';
import { subscribeAppUpdateNotice } from '../../src/host/appUpdateNotice';

const bridge = vi.hoisted(() => ({
  invoke: vi.fn<(command: string) => Promise<string | null>>(),
  listen:
    vi.fn<
      (event: string, callback: EventCallback<string>) => Promise<UnlistenFn>
    >(),
  unlisten: vi.fn(),
  notify: vi.fn(),
  dismiss: vi.fn(),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: bridge.invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen: bridge.listen }));
vi.mock('@repo/ui-kit/feedback/notify', () => ({ notify: bridge.notify }));

beforeEach(() => {
  vi.resetAllMocks();
  bridge.listen.mockResolvedValue(bridge.unlisten);
  bridge.notify.mockReturnValue({ dismiss: bridge.dismiss });
});

it('presents a completed update once whether it arrives before or during subscription', async () => {
  for (const duringSubscription of [false, true]) {
    bridge.notify.mockClear();
    bridge.invoke.mockImplementation(async () => {
      if (duringSubscription) {
        bridge.listen.mock.lastCall?.[1]({
          event: 'crystal://app-update-ready',
          id: 1,
          payload: '0.1.2',
        });
      }
      return '0.1.2';
    });
    const cleanup = await subscribeAppUpdateNotice();
    bridge.listen.mock.lastCall?.[1]({
      event: 'crystal://app-update-ready',
      id: 1,
      payload: '0.1.2',
    });
    expect(bridge.notify).toHaveBeenCalledExactlyOnceWith(
      'Update ready. Restart the app to use the new version.',
      {
        durationMs: 0,
        placement: 'bottom-right',
        dismissible: true,
        button: {
          text: 'Restart now',
          variant: 'primary',
          action: expect.any(Function),
        },
      },
    );
    cleanup();
  }
  expect(bridge.unlisten).toHaveBeenCalledTimes(2);
  expect(bridge.dismiss).toHaveBeenCalledTimes(2);
});

it('cleans up its event subscription when reading the snapshot fails', async () => {
  bridge.invoke.mockRejectedValue(new Error('bridge unavailable'));
  await expect(subscribeAppUpdateNotice()).rejects.toThrow(
    'bridge unavailable',
  );
  expect(bridge.unlisten).toHaveBeenCalledOnce();
  expect(bridge.notify).not.toHaveBeenCalled();
});

it('replaces the previous update notice without repeating the same version', async () => {
  bridge.invoke.mockResolvedValue('0.1.2');
  const cleanup = await subscribeAppUpdateNotice();
  const receive = bridge.listen.mock.lastCall![1];
  for (const payload of ['0.1.3', '0.1.3']) {
    receive({ event: 'crystal://app-update-ready', id: 1, payload });
  }
  expect(bridge.dismiss).toHaveBeenCalledOnce();
  expect(bridge.notify).toHaveBeenCalledTimes(2);
  cleanup();
});

it('requests one restart at a time and preserves the notice when restart fails', async () => {
  bridge.invoke.mockResolvedValueOnce('0.1.2');
  const cleanup = await subscribeAppUpdateNotice();
  const options: ToastOptions = bridge.notify.mock.lastCall![1];
  let fail!: (reason: Error) => void;
  bridge.invoke.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        fail = reject;
      }),
  );
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  expect(options.button!.action()).toBe(false);
  expect(options.button!.action()).toBe(false);
  expect(bridge.invoke.mock.calls).toEqual([
    ['app_update_ready'],
    ['app_update_restart'],
  ]);
  fail(new Error('bridge unavailable'));
  await vi.waitFor(() =>
    expect(bridge.notify).toHaveBeenLastCalledWith(
      'Couldn’t restart. Close and reopen the app to update.',
      { severity: 'error' },
    ),
  );
  bridge.invoke.mockResolvedValueOnce(null);
  options.button!.action();
  await vi.waitFor(() => expect(bridge.invoke).toHaveBeenCalledTimes(3));
  expect(bridge.dismiss).not.toHaveBeenCalled();
  warning.mockRestore();
  cleanup();
});
