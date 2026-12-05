import { describe, expect, it, afterEach, vi } from 'vitest';
import { act, render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Input } from '../../src/inputs/Input';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function holdAnimationFrames() {
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.push(callback);
    return frames.length;
  });
  return () => {
    act(() => frames.splice(0).forEach((callback) => callback(16)));
  };
}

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
  it.each(['click', 'tab'] as const)(
    'selects the starting value on %s so typing replaces it',
    async (activation) => {
      holdAnimationFrames();
      const user = userEvent.setup();
      const onChange = vi.fn();
      renderInput(onChange);
      const input = screen.getByLabelText<HTMLInputElement>('X');

      if (activation === 'click') await user.click(input);
      else await user.tab();

      expect(document.activeElement).toBe(input);
      expect(input.selectionStart).toBe(0);
      expect(input.selectionEnd).toBe(input.value.length);
      await user.keyboard('24{Enter}');
      expect(onChange).toHaveBeenCalledExactlyOnceWith(24);
    },
  );

  it('preserves digits typed before the next animation frame', async () => {
    const flushFrame = holdAnimationFrames();
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderInput(onChange);

    const input = screen.getByLabelText('X');
    await user.click(input);
    await user.clear(input);
    await user.keyboard('2');
    flushFrame();
    await user.keyboard('4{Enter}');

    expect(onChange).toHaveBeenCalledExactlyOnceWith(24);
  });

  it('does not reclaim focus after the user leaves before the next frame', async () => {
    const flushFrame = holdAnimationFrames();
    const user = userEvent.setup();
    renderInput(vi.fn());
    render(<button>Elsewhere</button>);

    await user.click(screen.getByLabelText('X'));
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
    await user.click(elsewhere);
    flushFrame();

    expect(document.activeElement).toBe(elsewhere);
  });

  it('releases focus on Enter and commits once through teardown', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { unmount } = renderInput(onChange);

    await user.click(screen.getByLabelText('X')); // read-only → editing
    const input = screen.getByLabelText('X');
    expect(document.activeElement).toBe(input);
    await user.clear(input);
    await user.type(input, '50');
    await user.keyboard('{Enter}');

    expect(document.activeElement).not.toBe(screen.getByLabelText('X'));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(50);
    unmount();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(50);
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

  it('releases focus and abandons the draft on Escape so canvas shortcuts work again', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { unmount } = renderInput(onChange);
    const input = screen.getByLabelText('X');
    await user.click(input);
    expect(document.activeElement).toBe(input);
    await user.keyboard('7{Escape}');
    expect(document.activeElement).not.toBe(screen.getByLabelText('X'));
    expect(onChange).not.toHaveBeenCalled();
    unmount();
    expect(onChange).not.toHaveBeenCalled();
  });
});
