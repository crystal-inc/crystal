/**
 * Putting a dialog away.
 *
 * The case worth holding is the one a dialog that handles Escape on its own
 * element cannot pass: the press that arrives AFTER focus has left the dialog's
 * subtree. That is not an exotic state: a Save button unmounts itself when the
 * form it belongs to closes, and the focus it held goes to <body> with it. A
 * full-screen modal that stops listening at that moment cannot be dismissed by
 * keyboard at all.
 */
import { useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Dialog } from '../../src/containers/Dialog';

/** A dialog whose only control removes itself on press, the way Save does. */
function DialogWithVanishingControl({ onClose }: { onClose: () => void }) {
  const [saved, setSaved] = useState(false);
  return (
    <Dialog open onClose={onClose} ariaLabel='Themes'>
      {saved ? (
        <span>Saved</span>
      ) : (
        <button type='button' onClick={() => setSaved(true)}>
          Save
        </button>
      )}
    </Dialog>
  );
}

describe('Dialog: Escape', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('closes once the control that held focus is gone', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<DialogWithVanishingControl onClose={onClose} />);

    await user.click(screen.getByRole('button', { name: 'Save' }));

    // The precondition, asserted rather than assumed: nothing inside the
    // dialog holds focus, so a key handler on the dialog's own element would
    // never see the press.
    const dialog = screen.getByRole('dialog');
    expect(dialog.contains(document.activeElement)).toBe(false);

    await user.keyboard('{Escape}');

    expect(onClose).toHaveBeenCalled();
  });

  it('ignores other keys and closes on Escape while focus is inside', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <Dialog open onClose={onClose} ariaLabel='Themes'>
        <button type='button'>Save</button>
      </Dialog>,
    );

    await user.keyboard('{Enter}');
    await user.keyboard('a');
    expect(onClose).not.toHaveBeenCalled();

    const save = screen.getByRole('button', { name: 'Save' });
    await user.click(save);
    expect(document.activeElement).toBe(save);

    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe('Dialog: outside press', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  // Outside-press is still this component's own: the floating element IS the
  // backdrop, so "outside" has to be read from the backdrop's own press.
  it('closes on a backdrop press only when enabled and stays open on an inside press', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const content = <button type='button'>Save</button>;
    const { rerender } = render(
      <Dialog open onClose={onClose} ariaLabel='Themes'>
        {content}
      </Dialog>,
    );

    await user.click(screen.getByRole('dialog'));
    expect(onClose).not.toHaveBeenCalled();

    rerender(
      <Dialog open onClose={onClose} ariaLabel='Themes' closeOnOutsideClick>
        {content}
      </Dialog>,
    );
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onClose).not.toHaveBeenCalled();

    await user.click(screen.getByRole('dialog'));
    expect(onClose).toHaveBeenCalledOnce();
  });
});

function ExplicitReturnDialog() {
  const target = useRef<HTMLButtonElement>(null);
  const other = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const extra = { returnFocus: target };
  return (
    <>
      <button
        ref={target}
        onClick={() => {
          other.current?.focus();
          setOpen(true);
        }}
      >
        Invite trigger
      </button>
      <button ref={other}>Other focus</button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        ariaLabel='Nested actual return'
        {...extra}
      >
        <input autoFocus aria-label='Invite email' />
        <button>Cancel</button>
      </Dialog>
    </>
  );
}
it('an explicit owned return target survives child autofocus and returns through the existing manager', async () => {
  const user = userEvent.setup();
  render(<ExplicitReturnDialog />);
  const target = screen.getByRole('button', { name: 'Invite trigger' });
  await user.click(target);
  const dialog = screen.getByRole('dialog', { name: 'Nested actual return' });
  for (let index = 0; index < 8; index++) {
    await user.tab();
    await waitFor(() =>
      expect(dialog.contains(document.activeElement)).toBe(true),
    );
  }
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(target));
});

it('dims centered modals by default and leaves draggable panels without a backdrop', () => {
  const { rerender } = render(
    <Dialog open onClose={vi.fn()} ariaLabel='Settings'>
      Settings
    </Dialog>,
  );
  const modal = screen.getByRole('dialog');
  expect(modal.classList.contains('bg-black/5')).toBe(true);
  expect(modal.classList.contains('dark:bg-black/10')).toBe(true);
  rerender(
    <Dialog open onClose={vi.fn()} ariaLabel='Tools' anchor={{ x: 20, y: 20 }}>
      Tools
    </Dialog>,
  );
  expect(document.querySelector('[data-dialog-backdrop]')).toBeNull();
});
