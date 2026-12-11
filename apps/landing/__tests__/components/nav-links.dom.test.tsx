import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NavLinks } from '../../src/components/nav-links';

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function setup() {
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  render(<NavLinks />);
  return {
    user,
    product: screen.getByRole('button', { name: 'Product' }),
    resources: screen.getByRole('button', { name: 'Resources' }),
  };
}

describe('NavLinks menus under a mouse', () => {
  it('stays open while the pointer crosses the gap to its panel', async () => {
    const { user, product } = setup();

    await user.hover(product);
    expect(product.getAttribute('aria-expanded')).toBe('true');

    // The pointer leaves the button beside it, on its way to a far column.
    await user.unhover(product);
    expect(product.getAttribute('aria-expanded')).toBe('true');

    // It reaches the panel: the menu is still there, and stays.
    await user.hover(product);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(product.getAttribute('aria-expanded')).toBe('true');
  });

  it('closes once the pointer has really gone', async () => {
    const { user, product } = setup();

    await user.hover(product);
    await user.unhover(product);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(product.getAttribute('aria-expanded')).toBe('false');
  });

  it('hands over at once to the next menu the pointer reaches', async () => {
    const { user, product, resources } = setup();

    await user.hover(product);
    await user.unhover(product);
    await user.hover(resources);

    expect(product.getAttribute('aria-expanded')).toBe('false');
    expect(resources.getAttribute('aria-expanded')).toBe('true');
  });
});
