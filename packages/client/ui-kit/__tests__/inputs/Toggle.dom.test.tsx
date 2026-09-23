import { describe, expect, it, afterEach, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toggle } from '../../src/inputs/Toggle';

/** Controlled wrapper — Toggle is props-in / callback-out. */
function Harness({ initial, label }: { initial: boolean; label: string }) {
  const [on, setOn] = useState(initial);
  return <Toggle aria-label={label} checked={on} onChange={setOn} />;
}

describe('<Toggle>', () => {
  afterEach(() => cleanup());

  it('exposes a native checkbox with the forwarded accessible name + checked state', () => {
    render(<Harness initial label='Show icon' />);
    const box = screen.getByRole('checkbox', {
      name: 'Show icon',
    }) as HTMLInputElement;
    expect(box.checked).toBe(true);
  });

  it('toggles on click and reports the new checked value', async () => {
    const user = userEvent.setup();
    render(<Harness initial={false} label='Show icon' />);
    const box = screen.getByRole('checkbox', {
      name: 'Show icon',
    }) as HTMLInputElement;
    expect(box.checked).toBe(false);

    await user.click(box);
    expect(box.checked).toBe(true);
  });

  it('does not fire onChange when disabled', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Toggle
        aria-label='Locked'
        checked={false}
        disabled
        onChange={onChange}
      />,
    );
    await user.click(screen.getByRole('checkbox', { name: 'Locked' }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('exposes an indeterminate mixed state and resolves it to checked', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Toggle
        aria-label='Mixed option'
        checked={false}
        mixed
        onChange={onChange}
      />,
    );

    const box = screen.getByRole('checkbox', {
      name: 'Mixed option',
    }) as HTMLInputElement;
    expect(box.getAttribute('aria-checked')).toBe('mixed');
    expect(box.indeterminate).toBe(true);

    await user.click(box);
    expect(onChange).toHaveBeenCalledWith(true);
  });
});
