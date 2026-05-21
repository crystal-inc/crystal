import { describe, expect, it, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { ColorSwatch } from '../../src/color/ColorSwatch';

afterEach(cleanup);

describe('<ColorSwatch mixed>', () => {
  it('renders "Mixed" label when mixed', () => {
    render(
      <ColorSwatch paint={{ type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } }} mixed />,
    );
    expect(screen.getByText(/mixed/i)).not.toBeNull();
  });

  it('does not render the "Mixed" label when not mixed', () => {
    render(
      <ColorSwatch paint={{ type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } }} />,
    );
    expect(screen.queryByText(/mixed/i)).toBeNull();
  });
});
