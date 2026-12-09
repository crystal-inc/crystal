import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, waitFor, act, cleanup } from '@testing-library/react';
import { Toaster } from '@repo/ui-kit/feedback/Toaster';
import {
  clearAllToasts,
  getToastsSnapshot,
} from '@repo/ui-kit/feedback/notify';
import type { NotifyHandle } from '@crystal/universal-plugin/session';
import { createNotifyPort } from '@/features/plugin-host/core/ports/notifyPort';

afterEach(() => {
  clearAllToasts();
  cleanup();
});

describe('plugin notify port → shared Toaster', () => {
  it('figma.notify → a toast appears; the handle`s cancel() removes it', async () => {
    const port = createNotifyPort();
    render(<Toaster />);

    let handle!: NotifyHandle;
    act(() => {
      handle = port.show('Hello from a plugin', { timeoutMs: 0 });
    });

    const message = await screen.findByText('Hello from a plugin');
    expect(message.closest('[aria-live]')?.getAttribute('aria-live')).toBe(
      'polite',
    );

    act(() => {
      handle.cancel();
    });
    await waitFor(() =>
      expect(screen.queryByText('Hello from a plugin')).toBeNull(),
    );
  });

  it('adapts the SDK error option to severity and uses one library announcement', async () => {
    render(<Toaster />);
    act(() => {
      createNotifyPort().show('Something went wrong', {
        timeoutMs: 0,
        error: true,
      });
    });
    const message = await screen.findByText('Something went wrong');
    expect(message.closest('[aria-live]')?.getAttribute('aria-live')).toBe(
      'polite',
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect(getToastsSnapshot().at(-1)?.severity).toBe('error');
  });

  it('auto-dismisses after the figma timeout', async () => {
    render(<Toaster />);
    act(() => {
      createNotifyPort().show('Transient', { timeoutMs: 30 });
    });
    expect(await screen.findByText('Transient')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Transient')).toBeNull(), {
      timeout: 2000,
    });
  });
});
