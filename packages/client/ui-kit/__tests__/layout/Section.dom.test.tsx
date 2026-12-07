import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Section } from '../../src/layout/Section';

afterEach(() => cleanup());

describe('<Section>', () => {
  it('keeps the header action and count separate from the collapse control', async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn();
    render(
      <Section
        label='Stroke'
        count={7}
        action={
          <button aria-label='Add stroke' onClick={onAdd}>
            +
          </button>
        }
      >
        <div>Stroke controls</div>
      </Section>,
    );

    const toggle = screen.getByRole('button', { name: 'Stroke' });
    expect(toggle.textContent).toContain('7');

    await user.click(screen.getByRole('button', { name: 'Add stroke' }));
    expect(onAdd).toHaveBeenCalledOnce();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');

    await user.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Stroke controls')).toBeNull();
  });
});
