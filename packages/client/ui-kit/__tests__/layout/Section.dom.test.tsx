import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Section } from '../../src/layout/Section';

afterEach(() => cleanup());

describe('<Section>', () => {
  it('uses a 36px header and one 12px content axis', () => {
    render(
      <Section label='Fill' action={<button aria-label='Add fill'>+</button>}>
        <div>Fill controls</div>
      </Section>,
    );

    const toggle = screen.getByRole('button', { name: 'Fill' });
    const header = toggle.parentElement;
    const body = screen.getByText('Fill controls').parentElement;

    expect(header).not.toBeNull();
    expect(body).not.toBeNull();
    expect(header!.classList.contains('h-9')).toBe(true);
    expect(header!.classList.contains('px-3')).toBe(true);
    expect(header!.classList.contains('py-3')).toBe(false);
    expect(body!.classList.contains('px-3')).toBe(true);
    expect(body!.classList.contains('pb-2.5')).toBe(true);
  });

  it('keeps the header action separate from the collapse action', async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn();
    render(
      <Section
        label='Stroke'
        action={
          <button aria-label='Add stroke' onClick={onAdd}>
            +
          </button>
        }
      >
        <div>Stroke controls</div>
      </Section>,
    );

    await user.click(screen.getByRole('button', { name: 'Add stroke' }));
    expect(onAdd).toHaveBeenCalledOnce();
    expect(
      screen
        .getByRole('button', { name: 'Stroke' })
        .getAttribute('aria-expanded'),
    ).toBe('true');

    await user.click(screen.getByRole('button', { name: 'Stroke' }));
    expect(screen.queryByText('Stroke controls')).toBeNull();
  });
});
