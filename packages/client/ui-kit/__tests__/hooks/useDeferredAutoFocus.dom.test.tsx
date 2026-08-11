import { describe, expect, it, afterEach } from 'vitest';
import { useState } from 'react';
import { render, screen, cleanup, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useDeferredAutoFocus } from '../../src/hooks/useDeferredAutoFocus';

/**
 * Stands in for "an overlay revealed this input and then restored focus as it
 * closed" — the exact sequence `autoFocus` loses to.
 */
function Harness({ restoreFocus }: { restoreFocus: boolean }) {
  const [editing, setEditing] = useState(false);
  const focusRef = useDeferredAutoFocus<HTMLInputElement>();

  return (
    <>
      <button
        type='button'
        onClick={(event) => {
          const trigger = event.currentTarget;
          setEditing(true);
          // An overlay's focus restore runs after the revealed input has
          // mounted, not before it.
          if (restoreFocus) queueMicrotask(() => trigger.focus());
        }}
      >
        Rename
      </button>
      {editing ? (
        <input ref={focusRef} aria-label='Name' defaultValue='Untitled' />
      ) : null}
    </>
  );
}

describe('useDeferredAutoFocus', () => {
  afterEach(() => cleanup());

  it('takes focus after an overlay restores it elsewhere', async () => {
    const user = userEvent.setup();
    render(<Harness restoreFocus />);

    await user.click(screen.getByRole('button', { name: 'Rename' }));

    const input = screen.getByRole('textbox', { name: 'Name' });
    await waitFor(() => expect(document.activeElement).toBe(input));
  });

  it('selects the existing text so typing replaces it', async () => {
    const user = userEvent.setup();
    render(<Harness restoreFocus={false} />);

    await user.click(screen.getByRole('button', { name: 'Rename' }));

    const input = screen.getByRole('textbox', {
      name: 'Name',
    }) as HTMLInputElement;
    await waitFor(() => expect(document.activeElement).toBe(input));

    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe('Untitled'.length);
  });

  it('leaves a caret the user already placed alone', async () => {
    const user = userEvent.setup();
    render(<Harness restoreFocus={false} />);

    await user.click(screen.getByRole('button', { name: 'Rename' }));

    const input = screen.getByRole('textbox', {
      name: 'Name',
    }) as HTMLInputElement;

    // Beat the deferred focus to it, the way a fast click into the field does.
    act(() => {
      input.focus();
      input.setSelectionRange(3, 3);
    });

    await new Promise((resolve) => requestAnimationFrame(resolve));

    expect(input.selectionStart).toBe(3);
    expect(input.selectionEnd).toBe(3);
  });
});
