import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AlphaSlider } from '../../src/color/AlphaSlider';

afterEach(cleanup);

describe('AlphaSlider transparency background', () => {
  it('shows a neutral gray-white checkerboard below the selected color', () => {
    render(
      <AlphaSlider
        value={0.5}
        color={{ r: 1, g: 0, b: 0, a: 1 }}
        onChange={vi.fn()}
      />,
    );

    const slider = screen.getByRole('slider', { name: 'Opacity' });
    const checkerboard = slider.parentElement?.firstElementChild as HTMLElement;
    const style = checkerboard.getAttribute('style') ?? '';

    expect(checkerboard.style.backgroundColor).toBe('rgb(255, 255, 255)');
    expect(style).toContain('rgb(217, 217, 217)');
    expect(style).not.toContain('rgb(255, 0, 0)');
  });
});
