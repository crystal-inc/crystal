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

  /**
   * The hairline under a section is the component's own chrome, not the
   * caller's. It stays on by default — every existing consumer relies on it —
   * and a surface that stacks sections without dividers opts out explicitly.
   *
   * This asserts the DOM contract (the inline declaration React writes), not a
   * rendered rule: jsdom computes no layout and this makes no visual claim.
   */
  it('draws the separator by default and omits it when opted out', () => {
    const sectionRoot = () =>
      screen.getByRole('button', { name: 'Fill' }).parentElement!.parentElement!;

    const { rerender } = render(
      <Section label='Fill'>
        <div>Fill controls</div>
      </Section>,
    );
    expect(sectionRoot().getAttribute('style')).toContain('border-bottom');

    rerender(
      <Section label='Fill' showSeparator={false}>
        <div>Fill controls</div>
      </Section>,
    );
    expect(sectionRoot().getAttribute('style') ?? '').not.toContain(
      'border-bottom',
    );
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

  it('shows a count after the label without changing the toggle name', () => {
    render(
      <Section label='Color' count={7}>
        <div>chips</div>
      </Section>,
    );
    const toggle = screen.getByRole('button', { name: 'Color' });
    expect(toggle.textContent).toContain('7');
  });
});
