import { describe, expect, it, afterEach, vi } from 'vitest';
import { render, screen, cleanup, act, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toaster } from '../../src/feedback/Toaster';
import { notify, clearAllToasts } from '../../src/feedback/notify';

afterEach(() => {
  clearAllToasts();
  cleanup();
  vi.useRealTimers();
});

describe('<Toaster> + notify()', () => {
  it('renders and dismisses a corner notification as an accessible status region', async () => {
    const user = userEvent.setup();
    const action = vi.fn(() => false);
    render(<Toaster />);
    act(() => {
      notify('Update ready', {
        durationMs: 0,
        placement: 'bottom-right',
        dismissible: true,
        button: { text: 'Restart now', action },
      });
    });
    const status = await screen.findByRole('status');
    expect(status.textContent).toContain('Update ready');
    expect(status.className).toContain('rounded-md');
    expect(
      status.closest('[data-sonner-toaster]')?.getAttribute('data-x-position'),
    ).toBe('right');
    await user.click(screen.getByRole('button', { name: 'Restart now' }));
    expect(action).toHaveBeenCalledOnce();
    expect(screen.getByRole('status')).toBe(status);
    await user.click(
      screen.getByRole('button', { name: 'Dismiss notification' }),
    );
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  });

  it('dismiss() from the handle removes the toast', async () => {
    render(<Toaster />);
    let handle!: { dismiss(): void };
    act(() => {
      handle = notify('Bound color', { durationMs: 0 });
    });
    expect(await screen.findByRole('status')).toBeTruthy();

    act(() => {
      handle.dismiss();
    });
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  });

  it('auto-dismisses after durationMs', async () => {
    render(<Toaster />);
    act(() => {
      notify('Transient', { durationMs: 30 });
    });
    expect(await screen.findByText('Transient')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Transient')).toBeNull(), {
      timeout: 2000,
    });
  });

  it('keeps a startup notification while a default notification expires', async () => {
    vi.useFakeTimers();
    notify('Persistent startup notice', { durationMs: 0 });
    render(<Toaster />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(screen.getByText('Persistent startup notice')).toBeTruthy();
    act(() => {
      notify('Default duration');
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(screen.getByText('Default duration')).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(screen.queryByText('Default duration')).toBeNull();
    expect(screen.getByText('Persistent startup notice')).toBeTruthy();
  });

  it('a button toast fires its action and dismisses on click', async () => {
    const user = userEvent.setup();
    const action = vi.fn();
    render(<Toaster />);
    act(() => {
      notify('Undo?', { durationMs: 0, button: { text: 'Undo', action } });
    });
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(action).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  });
});
