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
function Harness({ options, initial }: { options: SelectNode[]; initial: string }) {
  const [value, setValue] = useState(initial);
  return <Select aria-label="Test" value={value} onChange={setValue} options={options} />;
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
