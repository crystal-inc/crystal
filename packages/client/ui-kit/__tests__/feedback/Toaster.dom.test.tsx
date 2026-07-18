import { describe, expect, it, afterEach, vi } from 'vitest';
import { render, screen, cleanup, act, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toaster } from '../../src/feedback/Toaster';
import { notify, clearAllToasts } from '../../src/feedback/notify';

afterEach(() => {
  clearAllToasts();
  cleanup();
});

describe('<Toaster> + notify()', () => {
  it('renders a pushed toast as an accessible status region', async () => {
    render(<Toaster />);
    act(() => {
      notify('Saved', { durationMs: 0 });
    });
    const status = await screen.findByRole('status');
    expect(status.textContent).toContain('Saved');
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
    await waitFor(() => expect(screen.queryByText('Transient')).toBeNull(), { timeout: 2000 });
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
