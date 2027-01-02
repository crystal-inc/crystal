import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  clearAllToasts,
  getToastsSnapshot,
} from '@repo/ui-kit/feedback/notify';
import { Toaster } from '@repo/ui-kit/feedback/Toaster';
import { AppUpdateNotice } from '@/features/app-updates/AppUpdateNotice';
import { getClientHost } from '@/platform';

const previous = getClientHost().appUpdates;
afterEach(() => {
  cleanup();
  clearAllToasts();
  getClientHost().appUpdates = previous;
});

it('Later hides only the current offer and leaves the shell subscribed through withdrawal', async () => {
  let publish!: (version: string | null) => void;
  const unsubscribe = vi.fn();
  const restart = vi.fn(async () => {});
  getClientHost().appUpdates = {
    subscribeReady: async (listener) => {
      publish = listener;
      return unsubscribe;
    },
    subscribePreferences: vi.fn(),
    setChannel: vi.fn(),
    restart,
  };
  const view = render(
    <>
      <Toaster />
      <AppUpdateNotice />
    </>,
  );
  act(() => publish('1.0.20'));
  fireEvent.click(await screen.findByRole('button', { name: 'Later' }));
  await waitFor(() => expect(screen.queryByText('Update ready')).toBeNull());
  act(() => publish('1.0.20'));
  expect(getToastsSnapshot()).toEqual([]);
  expect(unsubscribe).not.toHaveBeenCalled();
  expect(restart).not.toHaveBeenCalled();

  act(() => {
    publish(null);
    publish('1.0.19');
  });
  const button = await screen.findByRole('button', { name: 'Restart now' });
  expect(screen.getByText('Restart Crystal to apply the update.')).toBeTruthy();
  act(() => publish(null));
  fireEvent.click(button);
  expect(restart).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.queryByText('Update ready')).toBeNull());
  view.unmount();
  expect(unsubscribe).toHaveBeenCalledOnce();
});
