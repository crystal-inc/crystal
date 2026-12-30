import { describe, expect, it, afterEach, vi } from 'vitest';
import { render, screen, cleanup, act, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CanvasToaster, Toaster } from '../../src/feedback/Toaster';
import { notify, clearAllToasts } from '../../src/feedback/notify';
import { RotateCw, Star } from '../../src/icons';

afterEach(() => {
  clearAllToasts();
  cleanup();
  vi.useRealTimers();
});

describe('<Toaster> + notify()', () => {
  it('announces errors once and dismisses error and info notifications after their actions', async () => {
    const user = userEvent.setup();
    render(<Toaster />);
    act(() => {
      notify('Could not save your changes.', {
        severity: 'error',
        durationMs: 0,
        button: { text: 'Try again', action: () => undefined },
      });
    });
    const message = await screen.findByText('Could not save your changes.');
    expect(message.closest('[aria-live]')?.getAttribute('aria-live')).toBe(
      'polite',
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Try again' }).className,
    ).toContain('--app-active-bg');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() =>
      expect(screen.queryByText('Could not save your changes.')).toBeNull(),
    );

    const action = vi.fn();
    act(() => {
      notify('Undo?', { durationMs: 0, button: { text: 'Undo', action } });
    });
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(action).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByText('Undo?')).toBeNull());
  });

  it('renders and dismisses a corner notification as an accessible status region', async () => {
    const user = userEvent.setup();
    const action = vi.fn(() => false);
    render(<Toaster />);
    act(() => {
      notify('Update ready', {
        durationMs: 0,
        dismissible: true,
        button: { text: 'Restart now', action },
      });
    });
    const message = await screen.findByText('Update ready');
    const status = message.parentElement!.parentElement!;
    expect(status.querySelector('svg')).toBeTruthy();
    expect(message.closest('[aria-live]')?.getAttribute('aria-live')).toBe(
      'polite',
    );
    expect(status.textContent).toContain('Update ready');
    expect(status.className).toContain('rounded-[12px]');
    expect(
      status.closest('[data-sonner-toaster]')?.getAttribute('data-x-position'),
    ).toBe('right');
    await user.click(screen.getByRole('button', { name: 'Restart now' }));
    expect(action).toHaveBeenCalledOnce();
    expect(screen.getByText('Update ready').parentElement!.parentElement).toBe(
      status,
    );
    await user.click(
      screen.getByRole('button', { name: 'Dismiss notification' }),
    );
    await waitFor(() => expect(screen.queryByText('Update ready')).toBeNull());
  });

  it('tells the caller once its toast is closed, not when it is replaced in place', async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();
    render(<Toaster />);
    act(() => {
      notify('Installing… 10%', {
        id: 'setup',
        durationMs: 0,
        dismissible: true,
        onDismiss,
      });
    });
    await screen.findByText('Installing… 10%');
    act(() => {
      notify('Installing… 40%', {
        id: 'setup',
        durationMs: 0,
        dismissible: true,
        onDismiss,
      });
    });
    await screen.findByText('Installing… 40%');
    expect(onDismiss).not.toHaveBeenCalled();
    await user.click(
      screen.getByRole('button', { name: 'Dismiss notification' }),
    );
    await waitFor(() => expect(onDismiss).toHaveBeenCalledOnce());
  });

  it('dismiss() from the handle removes the toast', async () => {
    render(<Toaster />);
    let handle!: { dismiss(): void };
    act(() => {
      handle = notify('Bound color', { durationMs: 0 });
    });
    const message = await screen.findByText('Bound color');
    expect(
      message.parentElement!.parentElement!.querySelector('svg'),
    ).toBeNull();

    act(() => {
      handle.dismiss();
    });
    await waitFor(() => expect(screen.queryByText('Bound color')).toBeNull());
  });

  it('expires short and default notifications without closing the startup notice', async () => {
    vi.useFakeTimers();
    notify('Persistent startup notice', { durationMs: 0 });
    render(<Toaster />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(screen.getByText('Persistent startup notice')).toBeTruthy();
    act(() => {
      notify('Default duration');
      notify('Transient', { durationMs: 30 });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(screen.getByText('Default duration')).toBeTruthy();
    expect(screen.getByText('Transient')).toBeTruthy();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(screen.queryByText('Transient')).toBeNull();
    expect(screen.getByText('Default duration')).toBeTruthy();
    expect(screen.getByText('Persistent startup notice')).toBeTruthy();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000);
    });
    expect(screen.queryByText('Default duration')).toBeNull();
    expect(screen.getByText('Persistent startup notice')).toBeTruthy();
  });

  it('shows a canvas notification at the top of a mounted canvas, else in the app corner', async () => {
    const placeOf = async (text: string) =>
      (await screen.findByText(text))
        .closest('[data-sonner-toaster]')
        ?.getAttribute('data-y-position');
    const view = render(
      <>
        <Toaster />
        <div style={{ position: 'relative' }}>
          <CanvasToaster />
        </div>
      </>,
    );
    act(() => {
      notify('About the canvas', { placement: 'canvas', durationMs: 0 });
      notify('About the app', { placement: 'app', durationMs: 0 });
    });
    expect(await placeOf('About the canvas')).toBe('top');
    expect(await placeOf('About the app')).toBe('bottom');

    view.rerender(<Toaster />);
    act(() => {
      notify('No canvas on screen', { placement: 'canvas', durationMs: 0 });
    });
    expect(await placeOf('No canvas on screen')).toBe('bottom');
  });

  it('replaces a toast in place by id, with a spinner and an icon-only action', async () => {
    const user = userEvent.setup();
    const retry = vi.fn();
    render(<Toaster />);
    act(() => {
      notify('Importing website…', { id: 'job', busy: true, durationMs: 0 });
    });
    expect(await screen.findByText('Importing website…')).toBeTruthy();
    act(() => {
      notify('Import failed', {
        id: 'job',
        severity: 'error',
        durationMs: 0,
        button: { text: 'Retry import', icon: RotateCw, action: retry },
      });
    });
    expect(await screen.findByText('Import failed')).toBeTruthy();
    expect(screen.queryByText('Importing website…')).toBeNull();
    const button = screen.getByRole('button', { name: 'Retry import' });
    expect(button.textContent).toBe('');
    await user.click(button);
    expect(retry).toHaveBeenCalledOnce();
  });

  it('shows an action icon beside its text when asked to', async () => {
    render(<Toaster />);
    act(() => {
      notify('Enjoying it?', {
        durationMs: 0,
        button: {
          text: 'Star on GitHub',
          icon: Star,
          iconWithText: true,
          action: () => undefined,
        },
      });
    });
    const button = await screen.findByRole('button', {
      name: 'Star on GitHub',
    });
    expect(button.textContent).toBe('Star on GitHub');
    expect(button.querySelector('svg')).not.toBeNull();
  });

  it('keeps an action label in the colour that reads on the primary button', async () => {
    render(<Toaster />);
    act(() => {
      notify('Enjoying it?', {
        durationMs: 0,
        button: { text: 'Star on GitHub', action: () => undefined },
      });
    });
    const button = await screen.findByRole('button', {
      name: 'Star on GitHub',
    });
    expect(button.classList).toContain('[background:var(--app-active-bg)]');
    expect(button.classList).toContain('text-[var(--app-active-fg)]');
  });

  it('closes through its text button when given one, and shows a title over the message', async () => {
    const user = userEvent.setup();
    render(<Toaster />);
    act(() => {
      notify('Restart to start using it.', {
        durationMs: 0,
        title: 'Update ready',
        dismissible: true,
        dismissText: 'Later',
        button: { text: 'Restart now', action: () => false },
      });
    });
    expect(await screen.findByText('Update ready')).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Dismiss notification' }),
    ).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Later' }));
    await waitFor(() =>
      expect(screen.queryByText('Restart to start using it.')).toBeNull(),
    );
  });
});
