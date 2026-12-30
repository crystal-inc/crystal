/**
 * A confirmation opened over an overlay holds that overlay open until it is
 * answered, and lets go when it is answered or when its asker goes away, so
 * the overlay can never be left unclosable.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useConfirmDialog } from '@/shared/components/ConfirmDialog';
import {
  DismissHoldContext,
  useDismissHoldOwner,
} from '@/shared/overlays/dismissHold';

afterEach(cleanup);

function Asker({ title }: { title: string }) {
  const { confirm, element } = useConfirmDialog();
  return (
    <>
      <button
        type='button'
        onClick={() => void confirm({ title, message: 'Really?' })}
      >
        Ask
      </button>
      {element}
    </>
  );
}

function Host({
  asking = true,
  title = 'Sure?',
}: {
  asking?: boolean;
  title?: string;
}) {
  const { hold, held } = useDismissHoldOwner();
  return (
    <DismissHoldContext value={hold}>
      <output aria-label='Held'>{held ? 'held' : 'free'}</output>
      {asking && <Asker title={title} />}
    </DismissHoldContext>
  );
}

const heldState = () =>
  screen.getByRole('status', { name: 'Held', hidden: true }).textContent;

describe('a confirmation holding its overlay', () => {
  it('releases the overlay after a real answer and after a fresh asker unmounts', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Host />);
    const status = screen.getByRole('status', { name: 'Held', hidden: true });
    expect(heldState()).toBe('free');

    await user.click(screen.getByRole('button', { name: 'Ask' }));
    const confirmation = await screen.findByRole('dialog', { name: 'Sure?' });
    expect(heldState()).toBe('held');
    await user.click(
      within(confirmation).getByRole('button', { name: 'Cancel' }),
    );
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Sure?' })).toBeNull();
      expect(heldState()).toBe('free');
    });

    rerender(<Host asking={false} />);
    rerender(<Host title='Close project?' />);
    expect(screen.getByRole('status', { name: 'Held', hidden: true })).toBe(
      status,
    );
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    await screen.findByRole('dialog', { name: 'Close project?' });
    expect(heldState()).toBe('held');

    rerender(<Host asking={false} />);
    await waitFor(() => {
      expect(
        screen.queryByRole('dialog', { name: 'Close project?' }),
      ).toBeNull();
      expect(heldState()).toBe('free');
    });
    expect(screen.getByRole('status', { name: 'Held', hidden: true })).toBe(
      status,
    );
  });

  it('answers no at once to a question asked after its asker went away', async () => {
    const hold = vi.fn(() => () => {});
    const { result, unmount } = renderHook(() =>
      useConfirmDialog({ hold: { hold } }),
    );
    unmount();
    const answered = vi.fn();
    void result.current.confirm({ message: 'Really?' }).then(answered);
    await waitFor(() => expect(answered).toHaveBeenCalledWith(false));
    expect(hold).not.toHaveBeenCalled();
  });
});
