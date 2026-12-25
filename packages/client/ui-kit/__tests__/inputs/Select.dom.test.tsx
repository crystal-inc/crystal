import { describe, expect, it, afterEach, vi } from 'vitest';
import { useState } from 'react';
import {
  render,
  screen,
  cleanup,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  Select,
  type SelectNode,
  type SelectProps,
} from '../../src/inputs/Select';
import { SelectTrigger } from '../../src/inputs/Select/SelectTrigger';
import { InputRow } from '../../src/inputs/InputRow';

const FLAT: SelectNode[] = [
  { value: 'normal', label: 'Normal' },
  { value: 'multiply', label: 'Multiply' },
  { value: 'screen', label: 'Screen' },
];

const NESTED: SelectNode[] = [
  { value: 'global', label: 'global' },
  { label: 'primitives', options: [{ value: 'brand', label: 'brand' }] },
];

/** Controlled wrapper: the Select is a props-in/callback-out component. */
function Harness({
  options,
  initial,
  menuMinWidth,
  selectionLabel,
  appearance,
}: {
  options: SelectNode[];
  initial: string;
  menuMinWidth?: number;
  selectionLabel?: SelectProps['selectionLabel'];
  appearance?: SelectProps['appearance'];
}) {
  const [value, setValue] = useState(initial);
  return (
    <Select
      aria-label='Test'
      value={value}
      onChange={setValue}
      options={options}
      menuMinWidth={menuMinWidth}
      selectionLabel={selectionLabel}
      appearance={appearance}
    />
  );
}

const trigger = () => screen.getByRole('combobox', { name: 'Test' });

describe('Select (custom dropdown)', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it.each(['single', 'multiple'])(
    'describes validation errors on the %s-value trigger through opening and correction',
    async (mode) => {
      const user = userEvent.setup();
      const props: SelectProps =
        mode === 'multiple'
          ? {
              multiple: true,
              values: ['normal'],
              onToggle: () => {},
              options: FLAT,
            }
          : { value: 'normal', onChange: () => {}, options: FLAT };
      const { rerender } = render(
        <>
          <Select
            {...props}
            aria-label='Test'
            aria-invalid
            aria-describedby='value-error'
          />
          <p id='value-error'>A value is required.</p>
        </>,
      );
      expect(trigger().getAttribute('aria-invalid')).toBe('true');
      expect(
        screen.getByRole('combobox', {
          name: 'Test',
          description: 'A value is required.',
        }),
      ).toBe(trigger());
      await user.click(trigger());
      await screen.findByRole('listbox');
      expect(trigger().getAttribute('aria-describedby')).toBe('value-error');
      await user.keyboard('{Escape}');
      rerender(<Select {...props} aria-label='Test' />);
      expect(trigger().getAttribute('aria-invalid')).toBeNull();
      expect(trigger().getAttribute('aria-describedby')).toBeNull();
    },
  );

  it('opens out of its own field and closes after an option is picked', async () => {
    const user = userEvent.setup();
    render(<Harness options={FLAT} initial='normal' />);
    expect(trigger().textContent).toContain('Normal');

    await user.click(trigger());
    const listbox = await screen.findByRole('listbox');
    expect(listbox.hasAttribute('aria-multiselectable')).toBe(false);
    const selected = screen.getByRole('option', { name: 'Normal' });
    // The field and its menu say where they meet, so both are straight there.
    expect(trigger().dataset.menuSide).toBe('bottom');
    const menu = listbox.querySelector('.field-menu[data-side="bottom"]');
    expect(menu?.contains(selected)).toBe(true);
    // What is picked says so with a mark at its end, not with a colour.
    expect(selected.querySelector('svg')).not.toBeNull();
    expect(
      screen.getByRole('option', { name: 'Multiply' }).querySelector('svg'),
    ).toBeNull();

    await user.click(screen.getByRole('option', { name: 'Multiply' }));
    expect(trigger().textContent).toContain('Multiply');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(trigger().dataset.menuSide).toBeUndefined();
  });

  it('opens a plain trigger at the end of a field out of the whole field', async () => {
    const user = userEvent.setup();
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(
      1024,
    );
    render(
      <InputRow>
        <input aria-label='Width' />
        <Harness options={FLAT} initial='normal' appearance='plain' />
      </InputRow>,
    );
    const field = screen.getByLabelText('Width').parentElement!;
    vi.spyOn(field, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(100, 100, 120, 24),
    );

    await user.click(trigger());
    const listbox = await screen.findByRole('listbox');
    expect(listbox.querySelector('.field-menu')).not.toBeNull();
    await waitFor(() => expect(listbox.style.minWidth).toBe('120px'));
    expect(listbox.style.getPropertyValue('--field-height')).toBe('24px');
  });

  it('opens a wide portaled menu on a card from a plain trigger', async () => {
    const user = userEvent.setup();
    // jsdom lays nothing out: give the menu a window to fit in.
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(
      1024,
    );
    const { container } = render(
      <Harness
        options={FLAT}
        initial='normal'
        appearance='plain'
        menuMinWidth={128}
      />,
    );

    expect(trigger().textContent).toContain('Normal');
    expect(trigger().querySelector('svg')).not.toBeNull();
    expect(trigger().className).not.toMatch(/(^| )bg-/);
    expect(trigger().style.border).toBe('');
    expect(trigger().classList.contains('rounded-md')).toBe(false);

    await user.click(trigger());
    const listbox = await screen.findByRole('listbox');
    expect(container.contains(listbox)).toBe(false);
    expect(listbox.style.minWidth).toBe('128px');
    expect(listbox.querySelector('[data-floating-container]')).not.toBeNull();
    expect(trigger().dataset.menuSide).toBeUndefined();
  });

  it('selects with arrows and Enter, then dismisses with Escape', async () => {
    const user = userEvent.setup();
    render(<Harness options={FLAT} initial='normal' />);

    await user.click(trigger());
    // Opening highlights the CURRENT value, but Floating UI moves that focus
    // asynchronously: wait for it, or the first arrow key races the open and
    // is spent landing on the list instead of stepping through it.
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('option', { name: 'Normal' }),
      ),
    );
    // active starts on the selected option (Normal); step down twice → Screen.
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');

    expect(trigger().textContent).toContain('Screen');
    expect(screen.queryByRole('listbox')).toBeNull();

    await user.click(trigger());
    const screenOption = await screen.findByRole('option', {
      name: 'Screen',
    });
    await waitFor(() => expect(document.activeElement).toBe(screenOption));
    await user.keyboard('{ArrowUp}');
    const multiplyOption = screen.getByRole('option', { name: 'Multiply' });
    await waitFor(() => expect(document.activeElement).toBe(multiplyOption));

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(trigger().textContent).toContain('Screen');
  });

  it('opens nested groups and can show the selection with or without its group path', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Harness options={NESTED} initial='brand' />);
    expect(trigger().textContent).toContain('primitives/brand');

    await user.click(trigger());
    expect(screen.getByText('primitives')).toBeTruthy();
    await user.click(screen.getByRole('option', { name: 'brand' }));
    expect(trigger().textContent).toContain('primitives/brand');

    rerender(
      <Harness options={NESTED} initial='brand' selectionLabel='option' />,
    );
    expect(trigger().textContent).toContain('brand');
    expect(trigger().textContent).not.toContain('primitives');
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
 * what "toggled" means for its domain. Here, plain set membership.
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

  it('picks and removes several values in one open menu with a live trigger summary', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <MultiHarness options={GROUPED} initial={[]} placeholder='No themes' />,
    );

    expect(trigger().textContent).toContain('No themes');
    await user.click(trigger());
    await user.click(await screen.findByRole('option', { name: 'Light' }));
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
    expect(trigger().textContent).toContain('Appearance/Light');
    expect(trigger().textContent).toContain('Density/Compact');

    rerender(
      <MultiHarness options={GROUPED} initial={[]} summary='2 active themes' />,
    );
    expect(trigger().textContent).toContain('2 active themes');
    expect(trigger().textContent).not.toContain('Appearance/Light');

    await user.click(
      screen.getByRole('option', { name: 'Compact', selected: true }),
    );
    expect(
      screen.getByRole('option', { name: 'Compact', selected: false }),
    ).toBeTruthy();
    expect(
      screen.getByRole('option', { name: 'Light', selected: true }),
    ).toBeTruthy();
  });

  it('keeps arrow-key navigation and Enter toggling', async () => {
    const user = userEvent.setup();
    render(<MultiHarness options={GROUPED} initial={['light']} />);

    await user.click(trigger());
    const listbox = await screen.findByRole('listbox');
    expect(listbox.getAttribute('aria-multiselectable')).toBe('true');
    expect(
      screen.getByRole('option', { name: 'Light', selected: true }),
    ).toBeTruthy();
    expect(
      screen.getByRole('option', { name: 'Dark', selected: false }),
    ).toBeTruthy();
    expect(
      screen.getByRole('option', { name: 'Compact', selected: false }),
    ).toBeTruthy();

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

  it('moves the highlight with typeahead only when the list is open', async () => {
    const user = userEvent.setup();
    render(<MultiHarness options={GROUPED} initial={[]} />);

    trigger().focus();
    await user.keyboard('comp');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(trigger().textContent).not.toContain('Compact');

    await user.click(trigger());
    await screen.findByRole('listbox');
    await user.keyboard('comp');

    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('option', { name: 'Compact' }),
      ),
    );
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

describe('Select trigger and callbacks', () => {
  afterEach(() => cleanup());

  it('keeps the default label trigger markup and classes unchanged', () => {
    render(
      <Select
        aria-label='Test'
        value='normal'
        onChange={() => {}}
        options={FLAT}
      />,
    );
    expect(trigger().className).toBe(
      'relative flex h-control items-center text-left text-control transition-colors bg-[var(--app-field-bg)] shadow-[var(--app-control-shadow)] rounded-md pl-2 pr-6 text-foreground-secondary outline-none focus-visible:ring-1 focus-visible:ring-foreground cursor-pointer',
    );
    expect(trigger().querySelector('[data-select-value]')?.className).toBe(
      'truncate',
    );
    expect(trigger()).toMatchInlineSnapshot(`
      <button
        aria-expanded="false"
        aria-haspopup="listbox"
        aria-label="Test"
        class="relative flex h-control items-center text-left text-control transition-colors bg-[var(--app-field-bg)] shadow-[var(--app-control-shadow)] rounded-md pl-2 pr-6 text-foreground-secondary outline-none focus-visible:ring-1 focus-visible:ring-foreground cursor-pointer"
        role="combobox"
        type="button"
        value="normal"
      >
        <span
          class="truncate"
          data-select-value=""
        >
          Normal
        </span>
        <svg
          class="pointer-events-none absolute top-1/2 -translate-y-1/2 text-app-label-muted right-2"
          color="currentColor"
          fill="none"
          height="10"
          stroke-width="1.5"
          viewBox="0 0 24 24"
          width="10"
          xmlns="http://www.w3.org/2000/svg"
        >
          <path
            d="M6 9L12 15L18 9"
            stroke="currentColor"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </button>
    `);
  });

  it('uses the selected icon alone and names the icon trigger with its tooltip', async () => {
    const user = userEvent.setup();
    const tooltip = 'Agent access: Full access';
    render(
      <Select
        trigger='icon'
        aria-label='Access mode'
        appearance='plain'
        value='full'
        onChange={() => {}}
        options={[
          {
            value: 'full',
            label: 'Full access',
            icon: <svg data-testid='shield' />,
            accent: 'var(--agent-full-access)',
          },
        ]}
        tooltip={tooltip}
      />,
    );

    const button = screen.getByRole('combobox');
    expect(button.textContent).toBe('');
    expect(button.classList.contains('size-control')).toBe(true);
    expect(button.classList.contains('h-control')).toBe(false);
    expect([...button.querySelectorAll('svg')]).toEqual([
      screen.getByTestId('shield'),
    ]);
    expect(button.getAttribute('aria-label')).toBe(tooltip);
    expect(button.style.color).toBe('var(--agent-full-access)');
    await user.hover(button);
    expect(await screen.findByText(tooltip)).toBeTruthy();
    await user.click(button);
    await screen.findByRole('listbox');
    expect(button.style.color).toBe('var(--agent-full-access)');
  });

  it('places each option icon before its label and applies the option accent', async () => {
    const user = userEvent.setup();
    render(
      <Select
        aria-label='Test'
        trigger='icon'
        value='ask'
        onChange={() => {}}
        options={[
          {
            value: 'ask',
            label: 'Ask for approval',
            icon: <svg data-testid='hand' />,
          },
          {
            value: 'full',
            label: 'Full access',
            icon: <svg data-testid='shield' />,
            accent: 'var(--agent-full-access)',
          },
        ]}
      />,
    );

    const button = trigger();
    expect(button.style.color).toBe('var(--app-label-muted)');
    await user.click(button);
    await screen.findByRole('listbox');
    expect(button.style.color).toBe('var(--foreground)');

    const ask = within(
      screen.getByRole('option', { name: 'Ask for approval' }),
    );
    const full = within(screen.getByRole('option', { name: 'Full access' }));
    const askLabel = ask.getByText('Ask for approval');
    const fullLabel = full.getByText('Full access');
    expect(
      askLabel.previousElementSibling?.contains(ask.getByTestId('hand')),
    ).toBe(true);
    expect(
      fullLabel.previousElementSibling?.contains(full.getByTestId('shield')),
    ).toBe(true);
    expect(fullLabel.style.color).toBe('var(--agent-full-access)');
    expect(full.getByTestId('shield').parentElement?.style.color).toBe(
      'var(--agent-full-access)',
    );
  });

  it('reports open then close on click and on Escape', async () => {
    const user = userEvent.setup();
    const calls: boolean[] = [];
    render(
      <Select
        aria-label='Test'
        value='normal'
        onChange={() => {}}
        onOpenChange={(next) => calls.push(next)}
        options={FLAT}
      />,
    );
    await user.click(trigger());
    await screen.findByRole('listbox');
    await user.keyboard('{Escape}');
    expect(calls).toEqual([true, false]);
  });

  it('renders a rich group note inside the menu', async () => {
    const user = userEvent.setup();
    render(
      <Select
        aria-label='Test'
        value='a'
        onChange={() => {}}
        options={[
          {
            label: 'Group',
            note: <span data-testid='chip'>x</span>,
            options: [{ value: 'a', label: 'A' }],
          },
        ]}
      />,
    );
    await user.click(trigger());
    const listbox = await screen.findByRole('listbox');
    expect(listbox.contains(screen.getByTestId('chip'))).toBe(true);
  });

  it('renders only the icon and chevron for an empty label', () => {
    render(
      <Select
        aria-label='Test'
        value=''
        placeholder=''
        onChange={() => {}}
        options={FLAT}
        leadingIcon={<svg data-testid='lead' />}
      />,
    );
    expect(screen.getByTestId('lead')).toBeTruthy();
    expect(trigger().querySelector('[data-select-value]')).toBeNull();
    expect(trigger().querySelectorAll('svg').length).toBe(2);
  });

  it('exports SelectTrigger for other pickers to render', () => {
    render(
      <SelectTrigger
        aria-label='Rail'
        appearance='surface'
        label='Claude'
        chevronSize={10}
        fadeText={false}
        disabled={false}
        open={false}
      />,
    );
    expect(
      screen.getByRole('combobox', { name: 'Rail' }).textContent,
    ).toContain('Claude');
  });
});
