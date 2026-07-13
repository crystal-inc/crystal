import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, waitFor, act, cleanup } from '@testing-library/react';
import { Toaster } from '@repo/ui-kit/feedback/Toaster';
import { clearAllToasts } from '@repo/ui-kit/feedback/notify';
import type { NotifyHandle } from '@glaze/universal-plugin/session';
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

    const status = await screen.findByRole('status');
    expect(status.textContent).toContain('Hello from a plugin');

    act(() => {
      handle.cancel();
    });
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  });

  it('an error toast still announces as a status region', async () => {
    render(<Toaster />);
    act(() => {
      createNotifyPort().show('Something went wrong', { timeoutMs: 0, error: true });
    });
    const status = await screen.findByRole('status');
    expect(status.textContent).toContain('Something went wrong');
  });

  it('auto-dismisses after the figma timeout', async () => {
    render(<Toaster />);
    act(() => {
      createNotifyPort().show('Transient', { timeoutMs: 30 });
    });
    expect(await screen.findByText('Transient')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Transient')).toBeNull(), { timeout: 2000 });
  });
});
