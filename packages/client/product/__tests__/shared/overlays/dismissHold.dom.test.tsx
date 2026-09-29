/**
 * A confirmation opened over an overlay holds that overlay open until it is
 * answered — and lets go when it is answered or when its asker goes away, so
 * the overlay can never be left unclosable.
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
  cleanup,
  render,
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

function Asker() {
  const { confirm, element } = useConfirmDialog();
  return (
    <>
      <button
        type='button'
        onClick={() => void confirm({ title: 'Sure?', message: 'Really?' })}
      >
        Ask
      </button>
      {element}
    </>
  );
}

function Host({ asking = true }: { asking?: boolean }) {
  const { hold, held } = useDismissHoldOwner();
  return (
    <DismissHoldContext value={hold}>
      <output aria-label='Held'>{held ? 'held' : 'free'}</output>
      {asking && <Asker />}
    </DismissHoldContext>
  );
}

const heldState = () =>
  screen.getByRole('status', { name: 'Held', hidden: true }).textContent;

describe('a confirmation holding its overlay', () => {
  it('holds while open and lets go once answered', async () => {
    const user = userEvent.setup();
    render(<Host />);
    expect(heldState()).toBe('free');

    await user.click(screen.getByRole('button', { name: 'Ask' }));
    const confirmation = await screen.findByRole('dialog', { name: 'Sure?' });
    expect(heldState()).toBe('held');

    await user.click(
      within(confirmation).getByRole('button', { name: 'Cancel' }),
    );
    await waitFor(() => expect(heldState()).toBe('free'));
  });

  it('lets go when the asker unmounts with the question still open', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Host />);
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    await screen.findByRole('dialog', { name: 'Sure?' });
    expect(heldState()).toBe('held');

    rerender(<Host asking={false} />);
    await waitFor(() => expect(heldState()).toBe('free'));
  });
});
