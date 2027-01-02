import { beforeEach, expect, it, vi } from 'vitest';
import type { ToastOptions } from '@repo/ui-kit/feedback/notify';
import { presentAppUpdates } from '@/features/app-updates/AppUpdateNotice';
import type { AppUpdatesHost } from '@/platform';

const toast = vi.hoisted(() => ({ notify: vi.fn(), dismiss: vi.fn() }));
vi.mock('@repo/ui-kit/feedback/notify', () => ({ notify: toast.notify }));

beforeEach(() => {
  vi.resetAllMocks();
  toast.notify.mockImplementation(() => ({ dismiss: toast.dismiss }));
});

function host(restart: AppUpdatesHost['restart'] = async () => {}) {
  let report!: (version: string | null) => void;
  const unsubscribe = vi.fn();
  const updates: AppUpdatesHost = {
    subscribeReady: vi.fn(async (listener) => {
      report = listener;
      return unsubscribe;
    }),
    subscribePreferences: vi.fn(),
    setChannel: vi.fn(),
    restart: vi.fn(restart),
  };
  return { updates, report: (v: string | null) => report(v), unsubscribe };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

it('shows one notice per version and replaces it for a newer one', async () => {
  const { updates, report, unsubscribe } = host();
  const stop = presentAppUpdates(updates);
  await flush();
  report('0.1.2');
  report('0.1.2');
  expect(toast.notify).toHaveBeenCalledExactlyOnceWith(
    'Restart Crystal to apply the update.',
    {
      durationMs: 0,
      placement: 'app',
      title: 'Update ready',
      dismissible: true,
      dismissText: 'Later',
      onDismiss: expect.any(Function),
      button: {
        text: 'Restart now',
        variant: 'primary',
        action: expect.any(Function),
      },
    },
  );
  report('0.1.3');
  expect(toast.dismiss).toHaveBeenCalledOnce();
  expect(toast.notify).toHaveBeenCalledTimes(2);

  stop();
  expect(unsubscribe).toHaveBeenCalledOnce();
  expect(toast.dismiss).toHaveBeenCalledTimes(2);
});

it('unsubscribes a subscription that resolves after teardown', async () => {
  const { updates, unsubscribe } = host();
  presentAppUpdates(updates)();
  await flush();
  expect(unsubscribe).toHaveBeenCalledOnce();
});

it('requests one restart at a time and keeps the notice when it fails', async () => {
  let fail!: (reason: Error) => void;
  const { updates, report } = host(
    () =>
      new Promise((_, reject) => {
        fail = reject;
      }),
  );
  const stop = presentAppUpdates(updates);
  await flush();
  report('0.1.2');
  const options: ToastOptions = toast.notify.mock.lastCall![1];
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  expect(options.button!.action()).toBe(false);
  expect(options.button!.action()).toBe(false);
  expect(updates.restart).toHaveBeenCalledOnce();
  fail(new Error('bridge unavailable'));
  await vi.waitFor(() =>
    expect(toast.notify).toHaveBeenLastCalledWith(
      'Couldn’t restart. Close and reopen the app to update.',
      { severity: 'error' },
    ),
  );
  expect(toast.dismiss).not.toHaveBeenCalled();
  warning.mockRestore();
  stop();
});

it('waits for the tour to release app notices, then shows the update', async () => {
  const { holdAppNotices } = await import('@/shared/app-notices/appNoticeHold');
  const release = holdAppNotices();
  const { updates, report } = host();
  const stop = presentAppUpdates(updates);
  await flush();
  report('0.2.0');
  expect(toast.notify).not.toHaveBeenCalled();
  release();
  expect(toast.notify).toHaveBeenCalledOnce();
  stop();
});

it('keeps a shown update when a hold starts afterwards', async () => {
  const { holdAppNotices } = await import('@/shared/app-notices/appNoticeHold');
  const { updates, report } = host();
  const stop = presentAppUpdates(updates);
  await flush();
  report('0.2.1');
  const release = holdAppNotices();
  expect(toast.notify).toHaveBeenCalledOnce();
  expect(toast.dismiss).not.toHaveBeenCalled();
  release();
  stop();
});

it('withdraws an update immediately and can offer the same version again', async () => {
  const { updates, report } = host();
  const stop = presentAppUpdates(updates);
  await flush();
  report('1.0.20');
  const stale: ToastOptions = toast.notify.mock.lastCall![1];
  report(null);
  report(null);
  expect(toast.dismiss).toHaveBeenCalledOnce();
  stale.button!.action();
  expect(updates.restart).not.toHaveBeenCalled();
  report('1.0.20');
  report('1.0.19');
  expect(toast.notify).toHaveBeenCalledTimes(3);
  expect(toast.notify).toHaveBeenLastCalledWith(
    'Restart Crystal to apply the update.',
    expect.objectContaining({ title: 'Update ready', dismissText: 'Later' }),
  );
  stop();
});

it('cancels a withdrawn notice before the tour releases it', async () => {
  const { holdAppNotices } = await import('@/shared/app-notices/appNoticeHold');
  const release = holdAppNotices();
  const { updates, report } = host();
  const stop = presentAppUpdates(updates);
  await flush();
  report('1.0.20');
  report(null);
  release();
  expect(toast.notify).not.toHaveBeenCalled();
  stop();
});

it('retires the old restart action even when the same version is offered again', () => {
  const { updates, report } = host();
  const stop = presentAppUpdates(updates);
  report('1.0.20');
  const stale: ToastOptions = toast.notify.mock.lastCall![1];
  report(null);
  report('1.0.20');
  stale.button!.action();
  expect(updates.restart).not.toHaveBeenCalled();
  const current: ToastOptions = toast.notify.mock.lastCall![1];
  current.button!.action();
  expect(updates.restart).toHaveBeenCalledOnce();
  stop();
});

it('ignores a late restart failure for a withdrawn offer after it is reissued', async () => {
  let reject!: (error: Error) => void;
  const { updates, report } = host(
    () =>
      new Promise((_, fail) => {
        reject = fail;
      }),
  );
  const stop = presentAppUpdates(updates);
  report('1.0.20');
  const original: ToastOptions = toast.notify.mock.lastCall![1];
  original.button!.action();
  report(null);
  report('1.0.20');
  reject(new Error('withdrawn'));
  await flush();
  expect(toast.notify).toHaveBeenCalledTimes(2);
  stop();
});

it('cancels the last held notice and ignores events after teardown', async () => {
  const { holdAppNotices } = await import('@/shared/app-notices/appNoticeHold');
  const release = holdAppNotices();
  const { updates, report, unsubscribe } = host();
  const stop = presentAppUpdates(updates);
  report('1.0.20');
  report('1.0.19');
  stop();
  release();
  report('1.0.21');
  await flush();
  expect(unsubscribe).toHaveBeenCalledOnce();
  expect(toast.notify).not.toHaveBeenCalled();
});

it('retiring a dismissed toast cannot revoke the next offer', () => {
  const { updates, report } = host();
  const stop = presentAppUpdates(updates);
  report('1.0.20');
  const first: ToastOptions = toast.notify.mock.lastCall![1];
  first.onDismiss!();
  first.button!.action();
  report('1.0.20');
  expect(toast.notify).toHaveBeenCalledOnce();
  expect(updates.restart).not.toHaveBeenCalled();
  report('1.0.19');
  const replacement: ToastOptions = toast.notify.mock.lastCall![1];
  first.onDismiss!();
  replacement.button!.action();
  expect(updates.restart).toHaveBeenCalledOnce();
  stop();
});
