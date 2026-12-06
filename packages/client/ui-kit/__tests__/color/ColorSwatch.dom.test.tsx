import { describe, expect, it, afterEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Paint } from '@repo/paint';
import { ColorSwatch } from '../../src/color/ColorSwatch';

afterEach(cleanup);

const RED: Paint = { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } };

describe('<ColorSwatch> element semantics', () => {
  it('renders an interactive <button> when given an onClick', async () => {
    const onClick = vi.fn();
    render(<ColorSwatch paint={RED} onClick={onClick} />);
    const btn = screen.getByRole('button');
    await userEvent.click(btn);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('shows a compact mixed marker on a presentational swatch without nesting buttons', () => {
    // Without an onClick the swatch is decorative — it must NOT be a <button>, or
    // placing it inside a color-row <button> nests buttons (invalid HTML → React
    // hydration error). It still renders the swatch box.
    const { container, rerender } = render(<ColorSwatch paint={RED} mixed />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(container.querySelector('button')).toBeNull();
    expect(container.firstElementChild?.tagName).toBe('SPAN');
    expect(screen.getByText('M')).not.toBeNull();

    rerender(<ColorSwatch paint={RED} />);
    expect(container.firstElementChild?.tagName).toBe('SPAN');
    expect(container.querySelector('button')).toBeNull();
    expect(screen.queryByText('M')).toBeNull();
  });
});
