import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ColorPickerPopover } from '../../src/color/ColorPickerPopover';
import type { ColorPickerCapabilities } from '../../src/color/types';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

const SOLID_ONLY: ColorPickerCapabilities = {
  paintTypes: ['solid'],
  solidOpacity: 'color-alpha',
  documentColors: false,
  advanced: false,
  placement: 'anchor',
};
const SURFACE = { width: 264, radius: 10, gap: 8, viewportPadding: 12 };

function renderPicker(initiallyActive = false, onChange = vi.fn()) {
  const anchor = document.createElement('button');
  document.body.appendChild(anchor);
  render(
    <ColorPickerPopover
      anchorElement={anchor}
      paint={{ type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } }}
      opacity={1}
      capabilities={SOLID_ONLY}
      surface={SURFACE}
      onChange={onChange}
      onClose={vi.fn()}
      extraTab={{
        title: 'Tokens',
        icon: <span aria-hidden='true'>T</span>,
        content: <p>token list</p>,
        initiallyActive,
      }}
    />,
  );
  return { onChange };
}

describe('<ColorPickerPopover extraTab>', () => {
  it('adds the tab even when the picker edits a single paint type', async () => {
    renderPicker();
    const tokens = screen.getByRole('button', { name: 'Tokens' });
    expect(
      screen
        .getByRole('button', { name: 'Solid' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(screen.queryByText('token list')).toBeNull();

    await userEvent.setup().click(tokens);

    expect(tokens.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('token list')).toBeTruthy();
  });

  it('can open on the tab, and going back to the current paint type emits nothing', async () => {
    const { onChange } = renderPicker(true);
    expect(screen.getByText('token list')).toBeTruthy();

    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Solid' }));

    expect(screen.queryByText('token list')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });
});
