import { describe, expect, it, afterEach } from 'vitest';
import { useState } from 'react';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Select, type SelectNode } from '../../src/inputs/Select';

const FLAT: SelectNode[] = [
  { value: 'normal', label: 'Normal' },
  { value: 'multiply', label: 'Multiply' },
  { value: 'screen', label: 'Screen' },
];

const NESTED: SelectNode[] = [
  { value: 'global', label: 'global' },
  { label: 'primitives', options: [{ value: 'brand', label: 'brand' }] },
];

/** Controlled wrapper — the Select is a props-in/callback-out component. */
function Harness({
  options,
  initial,
  menuZIndex,
}: {
  options: SelectNode[];
  initial: string;
  menuZIndex?: number;
}) {
  const [value, setValue] = useState(initial);
  return (
    <Select
      aria-label='Test'
      value={value}
      onChange={setValue}
      options={options}
      menuZIndex={menuZIndex}
    />
  );
}

const trigger = () => screen.getByRole('combobox', { name: 'Test' });

describe('Select (custom dropdown)', () => {
  afterEach(() => cleanup());

  it('opens on click and picks an option', async () => {
    const user = userEvent.setup();
    render(<Harness options={FLAT} initial="normal" />);
    expect(trigger().textContent).toContain('Normal');

    await user.click(trigger());
    await user.click(await screen.findByRole('option', { name: 'Multiply' }));

    expect(trigger().textContent).toContain('Multiply');
    expect(screen.queryByRole('listbox')).toBeNull(); // closed after pick
  });

  it('uses the compact panel menu surface and a neutral selected state', async () => {
    const user = userEvent.setup();
    render(<Harness options={FLAT} initial="normal" />);

    await user.click(trigger());

    const listbox = screen.getByRole('listbox');
    const selected = screen.getByRole('option', { name: 'Normal' });
    expect(listbox.classList.contains('rounded-md')).toBe(true);
    expect(listbox.classList.contains('p-1')).toBe(true);
    expect(listbox.style.background).toBe('var(--panel-bg)');
    expect(listbox.style.border).toBe('0.5px solid var(--panel-border)');
    expect(listbox.style.boxShadow).toBe('var(--panel-shadow)');
    expect(listbox.style.zIndex).toBe('');
    expect(listbox.classList.contains('z-50')).toBe(true);
    expect(selected.classList.contains('h-7')).toBe(true);
    expect(selected.classList.contains('bg-[var(--panel-bg)]')).toBe(true);
    expect(selected.classList.contains('ring-1')).toBe(true);
    expect(
      selected.classList.contains('ring-[var(--panel-border)]'),
    ).toBe(true);
    expect(selected.classList.contains('bg-[var(--primary)]')).toBe(false);
  });

  it('places a portaled menu on the requested overlay stack', async () => {
    const user = userEvent.setup();
    render(<Harness options={FLAT} initial='normal' menuZIndex={1002} />);

    await user.click(trigger());

    expect(screen.getByRole('listbox').style.zIndex).toBe('1002');
  });

  it('arrow-key navigation + Enter selects', async () => {
    const user = userEvent.setup();
    render(<Harness options={FLAT} initial="normal" />);

    await user.click(trigger());
    // Opening highlights the CURRENT value, but Floating UI moves that focus
    // asynchronously — wait for it, or the first arrow key races the open and
    // is spent landing on the list instead of stepping through it.
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('option', { name: 'Normal' }),
      ),
    );
    // active starts on the selected option (Normal); step down twice → Screen.
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');

    expect(trigger().textContent).toContain('Screen');
  });

  it('Escape closes without selecting', async () => {
    const user = userEvent.setup();
    render(<Harness options={FLAT} initial="normal" />);

    await user.click(trigger());
    expect(screen.getByRole('listbox')).toBeTruthy();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(trigger().textContent).toContain('Normal');
  });

  it('renders nested groups; trigger shows the selection breadcrumb', async () => {
    const user = userEvent.setup();
    render(<Harness options={NESTED} initial="brand" />);
    // Closed trigger disambiguates the nested leaf with its group path.
    expect(trigger().textContent).toContain('primitives/brand');

    await user.click(trigger());
    expect(screen.getByText('primitives')).toBeTruthy(); // group header
    await user.click(screen.getByRole('option', { name: 'brand' }));
    expect(trigger().textContent).toContain('primitives/brand');
  });
});
