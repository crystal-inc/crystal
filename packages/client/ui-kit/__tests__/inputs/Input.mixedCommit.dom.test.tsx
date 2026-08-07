/**
 * Committing out of the MIXED branch — once on Enter, never on Escape.
 *
 * Both keys leave the field by calling `blur()`, so the blur handler runs in the
 * same tick with a closure captured BEFORE the key handler cleared the draft. It
 * therefore used to see the value that had just been committed (or just been
 * abandoned) and act on it a second time: Enter fired two writes, and Escape —
 * which must not write at all — fired one.
 *
 * A duplicated write is not merely wasteful. Downstream a write is a labelled
 * workspace action, and a second one opening while the first is still in flight
 * is REFUSED as nested, so the redundant commit surfaces as an unhandled
 * rejection on an ordinary keystroke.
 */
import { describe, expect, it, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Input } from '../../src/inputs/Input';

afterEach(cleanup);

function renderMixed(onChange: (v: number) => void) {
  render(
    <Input.Provider value={0} mixed onChange={onChange}>
      <Input.Root>
        <Input.Value aria-label="X" />
      </Input.Root>
    </Input.Provider>,
  );
  return screen.getByLabelText('X') as HTMLInputElement;
}

describe('<Input mixed> commit', () => {
  it('Enter commits the typed value exactly once', async () => {
    const user = userEvent.setup();
    const commits: number[] = [];
    const input = renderMixed((v) => commits.push(v));

    await user.click(input);
    await user.type(input, '45');
    await user.keyboard('{Enter}');

    expect(commits).toEqual([45]);
  });

  it('Escape abandons the draft and commits nothing', async () => {
    const user = userEvent.setup();
    const commits: number[] = [];
    const input = renderMixed((v) => commits.push(v));

    await user.click(input);
    await user.type(input, '45');
    await user.keyboard('{Escape}');

    expect(commits).toEqual([]);
    expect(input.value).toBe('');
  });

  it('blurring with a draft still commits it exactly once', async () => {
    const user = userEvent.setup();
    const commits: number[] = [];
    const input = renderMixed((v) => commits.push(v));

    await user.click(input);
    await user.type(input, '45');
    await user.tab();

    expect(commits).toEqual([45]);
  });

  it('blurring an untouched mixed field commits nothing', async () => {
    const user = userEvent.setup();
    const commits: number[] = [];
    const input = renderMixed((v) => commits.push(v));

    await user.click(input);
    await user.tab();

    expect(commits).toEqual([]);
  });

  /**
   * WHAT KEEPS THIS GREEN IS THE GUARD, not the arithmetic underneath it.
   *
   * `Value`'s Enter handler checks for a non-empty draft before committing, the
   * same check blur makes. Today that check is invisible from out here: with it
   * removed, Enter calls `commitEdit('')`, `Provider` runs `parseFloat('')`, and
   * the `NaN` is refused before `onChange` — so this case passes either way on
   * the CURRENT provider.
   *
   * It is written at this level anyway, because the contract worth pinning is
   * the user-visible one and its `blur` sibling above pins the same thing the
   * same way. But the moment `commitEdit` does ANYTHING with an empty draft —
   * coerces it, defaults it, reports it — the guard becomes the only thing
   * standing between an idle keystroke and a value nobody typed, and this case
   * becomes the one that catches it. Verified by pairing the two changes:
   * with `parseFloat(raw) || 0` in `Provider`, the guarded handler still commits
   * nothing and the unguarded one writes a 0.
   *
   * Do not "simplify" this to a spy on `commitEdit`. That would pin an internal
   * call name against the convention of every other case in this file.
   */
  it('Enter on an untouched mixed field commits nothing and keeps it mixed', async () => {
    const user = userEvent.setup();
    const commits: number[] = [];
    const input = renderMixed((v) => commits.push(v));

    await user.click(input);
    await user.keyboard('{Enter}');

    expect(commits).toEqual([]);
    // Still MIXED, still empty — Enter on nothing is not an edit, so the field
    // must not fall through to a concrete value or a stale draft.
    expect(input.value).toBe('');
    expect(input.placeholder).toBe('Mixed');
  });
});
