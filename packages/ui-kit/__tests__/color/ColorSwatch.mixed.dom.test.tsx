import { describe, expect, it, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { ColorSwatch } from '../../src/color/ColorSwatch';

afterEach(cleanup);

describe('<ColorSwatch mixed>', () => {
  it('renders the compact "M" indicator when mixed (not the full word — it must fit an 18px swatch)', () => {
    render(
      <ColorSwatch paint={{ type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } }} mixed />,
    );
    expect(screen.getByText('M')).not.toBeNull();
  });

  it('does not render the "M" indicator when not mixed', () => {
    render(
      <ColorSwatch paint={{ type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } }} />,
    );
    expect(screen.queryByText('M')).toBeNull();
  });
});
