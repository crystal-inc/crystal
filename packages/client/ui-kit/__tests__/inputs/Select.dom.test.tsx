import { describe, expect, it, afterEach } from 'vitest';
import { useState } from 'react';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  Select,
  type SelectNode,
  type SelectProps,
} from '../../src/inputs/Select';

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
  menuMinWidth,
  menuSurface,
}: {
  options: SelectNode[];
  initial: string;
  menuZIndex?: number;
  menuMinWidth?: number;
  menuSurface?: SelectProps['menuSurface'];
}) {
  const [value, setValue] = useState(initial);
  return (
    <Select
      aria-label='Test'
      value={value}
      onChange={setValue}
      options={options}
      menuZIndex={menuZIndex}
      menuMinWidth={menuMinWidth}
      menuSurface={menuSurface}
    />
  );
}

const trigger = () => screen.getByRole('combobox', { name: 'Test' });

describe('Select (custom dropdown)', () => {
  afterEach(() => cleanup());

  it.each(['single', 'multiple'])('describes validation errors on the %s-value trigger through opening and correction', async (mode) => {
    const user = userEvent.setup();
    const props: SelectProps = mode === 'multiple'
      ? { multiple: true, values: ['normal'], onToggle: () => {}, options: FLAT }
      : { value: 'normal', onChange: () => {}, options: FLAT };
    const { rerender } = render(
      <>
        <Select {...props} aria-label='Test' aria-invalid aria-describedby='value-error' />
        <p id='value-error'>A value is required.</p>
      </>,
    );
    expect(trigger().getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('combobox', { name: 'Test', description: 'A value is required.' })).toBe(trigger());
    await user.click(trigger());
    await screen.findByRole('listbox');
    expect(trigger().getAttribute('aria-describedby')).toBe('value-error');
    await user.keyboard('{Escape}');
    rerender(<Select {...props} aria-label='Test' />);
    expect(trigger().getAttribute('aria-invalid')).toBeNull();
    expect(trigger().getAttribute('aria-describedby')).toBeNull();
  });

  it('can render a plain text trigger without a control surface', () => {
    render(
      <Select
        aria-label='Test'
        value='normal'
        onChange={() => undefined}
        options={FLAT}
        appearance='plain'
      />,
    );

    expect(trigger().textContent).toContain('Normal');
    expect(trigger().querySelector('svg')).not.toBeNull();
    expect(trigger().style.background).toBe('transparent');
    expect(trigger().style.border).toBe('');
    expect(trigger().classList.contains('rounded-md')).toBe(false);
  });

  it('opens on click and picks an option', async () => {
    const user = userEvent.setup();
    render(<Harness options={FLAT} initial='normal' />);
    expect(trigger().textContent).toContain('Normal');

    await user.click(trigger());
    await user.click(await screen.findByRole('option', { name: 'Multiply' }));

    expect(trigger().textContent).toContain('Multiply');
    expect(screen.queryByRole('listbox')).toBeNull(); // closed after pick
  });

  it('uses the compact panel menu surface and a neutral selected state', async () => {
    const user = userEvent.setup();
    render(<Harness options={FLAT} initial='normal' />);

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
    expect(selected.classList.contains('ring-[var(--panel-border)]')).toBe(
      true,
    );
    expect(selected.classList.contains('bg-[var(--primary)]')).toBe(false);
  });

  it('places a portaled menu on the requested overlay stack', async () => {
    const user = userEvent.setup();
    render(<Harness options={FLAT} initial='normal' menuZIndex={1002} />);

    await user.click(trigger());

    expect(screen.getByRole('listbox').style.zIndex).toBe('1002');
  });

  it('can keep a compact trigger while giving its option menu a usable width', async () => {
    const user = userEvent.setup();
    render(<Harness options={FLAT} initial='normal' menuMinWidth={128} />);

    await user.click(trigger());

    expect(screen.getByRole('listbox').style.minWidth).toBe('128px');
  });

  it.each(['panel', 'floating'] as const)(
    'arrow-key navigation + Enter selects in the %s menu',
    async (menuSurface) => {
      const user = userEvent.setup();
      render(
        <Harness options={FLAT} initial='normal' menuSurface={menuSurface} />,
      );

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
    },
  );

  it.each(['panel', 'floating'] as const)(
    'Escape closes the %s menu without selecting',
    async (menuSurface) => {
      const user = userEvent.setup();
      render(
        <Harness options={FLAT} initial='normal' menuSurface={menuSurface} />,
      );

      await user.click(trigger());
      expect(screen.getByRole('listbox')).toBeTruthy();

      await user.keyboard('{Escape}');
      expect(screen.queryByRole('listbox')).toBeNull();
      expect(trigger().textContent).toContain('Normal');
    },
  );

  it('renders nested groups; trigger shows the selection breadcrumb', async () => {
    const user = userEvent.setup();
    render(<Harness options={NESTED} initial='brand' />);
    // Closed trigger disambiguates the nested leaf with its group path.
    expect(trigger().textContent).toContain('primitives/brand');

    await user.click(trigger());
    expect(screen.getByText('primitives')).toBeTruthy(); // group header
    await user.click(screen.getByRole('option', { name: 'brand' }));
    expect(trigger().textContent).toContain('primitives/brand');
  });

  it('can name a nested selection by its option alone', () => {
    render(
      <Select
        aria-label='Test'
        value='brand'
        options={NESTED}
        selectionLabel='option'
        onChange={() => undefined}
      />,
    );
    expect(trigger().textContent).toContain('brand');
    expect(trigger().textContent).not.toContain('primitives');
  });

  it('marks the listbox single-selectable', async () => {
    const user = userEvent.setup();
    render(<Harness options={FLAT} initial='normal' />);

    await user.click(trigger());

    expect(
      screen.getByRole('listbox').hasAttribute('aria-multiselectable'),
    ).toBe(false);
  });
});

const GROUPED: SelectNode[] = [
  {
    label: 'Appearance',
    options: [
      { value: 'light', label: 'Light' },
      { value: 'dark', label: 'Dark' },
    ],
  },
  {
    label: 'Density',
    options: [{ value: 'compact', label: 'Compact' }],
  },
];

/**
 * Controlled multi-select wrapper. `onToggle` names ONE leaf; the caller owns
 * what "toggled" means for its domain — here, plain set membership.
 */
function MultiHarness({
  options,
  initial,
  summary,
  placeholder,
}: {
  options: SelectNode[];
  initial: readonly string[];
  summary?: string;
  placeholder?: string;
}) {
  const [values, setValues] = useState<readonly string[]>(initial);
  return (
    <Select
      aria-label='Test'
      multiple
      values={values}
      onToggle={(value) =>
        setValues((prev) =>
          prev.includes(value)
            ? prev.filter((v) => v !== value)
            : [...prev, value],
        )
      }
      options={options}
      summary={summary}
      placeholder={placeholder}
    />
  );
}

describe('Select (multiple)', () => {
  afterEach(() => cleanup());

  it('exposes a multi-selectable listbox with per-option selected state', async () => {
    const user = userEvent.setup();
    render(<MultiHarness options={GROUPED} initial={['light']} />);

    await user.click(trigger());

    expect(
      screen.getByRole('listbox').getAttribute('aria-multiselectable'),
    ).toBe('true');
    expect(
      screen.getByRole('option', { name: 'Light', selected: true }),
    ).toBeTruthy();
    expect(
      screen.getByRole('option', { name: 'Dark', selected: false }),
    ).toBeTruthy();
    expect(
      screen.getByRole('option', { name: 'Compact', selected: false }),
    ).toBeTruthy();
  });

  it('toggles values without closing the menu, so several can be picked in one visit', async () => {
    const user = userEvent.setup();
    render(<MultiHarness options={GROUPED} initial={[]} />);

    await user.click(trigger());
    await user.click(await screen.findByRole('option', { name: 'Light' }));

    // Still open — that is the whole point of the mode.
    expect(screen.getByRole('listbox')).toBeTruthy();
    expect(
      screen.getByRole('option', { name: 'Light', selected: true }),
    ).toBeTruthy();

    await user.click(screen.getByRole('option', { name: 'Compact' }));

    expect(
      screen.getByRole('option', { name: 'Light', selected: true }),
    ).toBeTruthy();
    expect(
      screen.getByRole('option', { name: 'Compact', selected: true }),
    ).toBeTruthy();
  });

  it('reports an already-selected value again, so the caller can deselect it', async () => {
    const user = userEvent.setup();
    render(<MultiHarness options={GROUPED} initial={['dark']} />);

    await user.click(trigger());
    await user.click(await screen.findByRole('option', { name: 'Dark' }));

    expect(
      screen.getByRole('option', { name: 'Dark', selected: false }),
    ).toBeTruthy();
  });

  it('falls back to the placeholder when nothing is selected', () => {
    render(
      <MultiHarness options={GROUPED} initial={[]} placeholder='No themes' />,
    );

    expect(trigger().textContent).toContain('No themes');
  });

  it('defaults the trigger to the selected leaves, like single mode', () => {
    render(<MultiHarness options={GROUPED} initial={['light', 'compact']} />);

    expect(trigger().textContent).toContain('Appearance/Light');
    expect(trigger().textContent).toContain('Density/Compact');
  });

  it('lets the caller name the selection itself', () => {
    render(
      <MultiHarness
        options={GROUPED}
        initial={['light', 'compact']}
        summary='2 active themes'
      />,
    );

    expect(trigger().textContent).toContain('2 active themes');
    expect(trigger().textContent).not.toContain('Appearance/Light');
  });

  it('keeps arrow-key navigation and Enter toggling', async () => {
    const user = userEvent.setup();
    render(<MultiHarness options={GROUPED} initial={['light']} />);

    await user.click(trigger());
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('option', { name: 'Light' }),
      ),
    );
    // Group headers are not navigable, so one step down lands on Dark.
    await user.keyboard('{ArrowDown}{Enter}');

    expect(
      screen.getByRole('option', { name: 'Dark', selected: true }),
    ).toBeTruthy();
    expect(
      screen.getByRole('option', { name: 'Light', selected: true }),
    ).toBeTruthy();
  });

  it('keeps typeahead moving the highlight while the list is open', async () => {
    const user = userEvent.setup();
    render(<MultiHarness options={GROUPED} initial={[]} />);

    await user.click(trigger());
    await screen.findByRole('listbox');
    await user.keyboard('comp');

    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('option', { name: 'Compact' }),
      ),
    );
  });

  it('never toggles from a closed trigger, so a keystroke cannot make a hidden edit', async () => {
    const user = userEvent.setup();
    render(<MultiHarness options={GROUPED} initial={[]} />);

    trigger().focus();
    await user.keyboard('comp');

    expect(screen.queryByRole('listbox')).toBeNull();
    expect(trigger().textContent).not.toContain('Compact');
  });
});


it('skips separators during keyboard navigation and retains selected option labels', async () => {
  const user = userEvent.setup();
  render(
    <Harness
      initial='round'
      options={[
        { value: 'none', label: 'Square' },
        { value: 'round', label: 'Round' },
        { type: 'separator' },
        { value: 'arrow', label: 'Arrow' },
      ]}
    />,
  );
  await user.click(trigger());
  expect(screen.getByRole('separator')).toBeTruthy();
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole('option', { name: 'Round' }),
    ),
  );
  await user.keyboard('{ArrowDown}{Enter}');
  expect(trigger().textContent).toContain('Arrow');
  await user.click(trigger());
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole('option', { name: 'Arrow' }),
    ),
  );
  await user.keyboard('{ArrowUp}{Enter}');
  expect(trigger().textContent).toContain('Round');
});
