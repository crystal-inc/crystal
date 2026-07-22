import { describe, expect, it, afterEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Input } from '../../src/inputs/Input';

afterEach(cleanup);

function renderInput(onChange: (v: number) => void) {
  return render(
    <Input.Provider value={42} onChange={onChange}>
      <Input.Root>
        <Input.Value aria-label="X" />
      </Input.Root>
    </Input.Provider>,
  );
}

/**
 * Locks in the `Value` editing-commit lifecycle after the react-hooks/refs fix
 * (latest-ref in a commit effect + unmount-only cleanup). The fix is delicate
 * because `commitEdit` flips `editing` false, so the OLD cleanup fired on every
 * commit-transition; these guard that it now commits from EXACTLY one place.
 */
describe('<Input.Value> editing commit lifecycle', () => {
  it('commits exactly once on Enter (no double-commit from the cleanup)', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderInput(onChange);

    await user.click(screen.getByLabelText('X')); // read-only → editing
    const input = screen.getByLabelText('X');
    await user.clear(input);
    await user.type(input, '50');
    await user.keyboard('{Enter}');

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(50);
  });

  it('commits the live draft when the input unmounts while editing', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { unmount } = renderInput(onChange);

    // Enter editing — the draft is primed to the current value (42) and mirrored
    // SYNCHRONOUSLY into the ref the unmount cleanup reads. (The render-phase
    // mirror is load-bearing here: an effect-write lags a render and would
    // commit a stale draft on immediate unmount.)
    await user.click(screen.getByLabelText('X'));
    expect(onChange).not.toHaveBeenCalled(); // entering editing doesn't commit

    unmount();

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(42);
  });

  it('does not commit on a clean teardown when not editing', () => {
    const onChange = vi.fn();
    const { unmount } = renderInput(onChange);
    unmount();
    expect(onChange).not.toHaveBeenCalled();
  });
});
