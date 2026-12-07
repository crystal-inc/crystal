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
  it('keeps untouched or abandoned drafts mixed and commits edits once for Enter or blur', async () => {
    const user = userEvent.setup();
    const commits: number[] = [];
    const input = renderMixed((v) => commits.push(v));

    // Leaving an untouched mixed field must never coerce its empty draft.
    await user.click(input);
    expect(document.activeElement).toBe(input);
    await user.tab();
    expect(document.activeElement).not.toBe(input);
    expect(commits).toEqual([]);

    await user.click(input);
    expect(document.activeElement).toBe(input);
    await user.keyboard('{Enter}');
    expect(document.activeElement).not.toBe(input);
    expect(commits).toEqual([]);
    expect(input.value).toBe('');
    expect(input.placeholder).toBe('Mixed');

    await user.click(input);
    expect(document.activeElement).toBe(input);
    await user.type(input, '89');
    await user.keyboard('{Escape}');
    expect(document.activeElement).not.toBe(input);
    expect(commits).toEqual([]);
    expect(input.value).toBe('');

    await user.click(input);
    expect(document.activeElement).toBe(input);
    await user.type(input, '45');
    await user.keyboard('{Enter}');
    expect(document.activeElement).not.toBe(input);
    expect(commits).toEqual([45]);

    await user.click(input);
    expect(document.activeElement).toBe(input);
    await user.type(input, '67');
    await user.tab();
    expect(document.activeElement).not.toBe(input);
    expect(commits).toEqual([45, 67]);
  });
});
