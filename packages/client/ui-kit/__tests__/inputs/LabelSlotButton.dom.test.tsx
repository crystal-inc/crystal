import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LabelSlotButton } from '../../src/inputs/LabelSlotButton';

function slot(onClick: () => void, focusable?: boolean) {
  return (
    <>
      <input aria-label='Before' />
      <LabelSlotButton
        ariaLabel='Token binding: Font family'
        idle='F'
        active='*'
        focusable={focusable}
        onClick={onClick}
      />
    </>
  );
}

describe('<LabelSlotButton>', () => {
  afterEach(() => cleanup());

  it('is not a tab stop by default — the field it labels is', async () => {
    const user = userEvent.setup();
    render(slot(vi.fn()));
    const button = screen.getByRole('button', { name: 'Token binding: Font family' });
    expect(button.tabIndex).toBe(-1);

    await user.click(screen.getByRole('textbox', { name: 'Before' }));
    await user.tab();
    expect(document.activeElement).not.toBe(button);
  });

  it('with `focusable`, Tab reaches it and Enter / Space activate it', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(slot(onClick, true));
    const button = screen.getByRole('button', { name: 'Token binding: Font family' });

    await user.click(screen.getByRole('textbox', { name: 'Before' }));
    await user.tab();
    expect(document.activeElement).toBe(button);

    await user.keyboard('{Enter}');
    expect(onClick).toHaveBeenCalledTimes(1);
    await user.keyboard(' ');
    expect(onClick).toHaveBeenCalledTimes(2);
  });
});
