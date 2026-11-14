import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import type { ProgramInputSpec } from '@repo/paint';
import type { ProgramKnobValue } from '@/features/editor/core/utils/programInputsAcross';
import { MIXED } from '@/features/editor/core/utils/mixed';
import { ProgramInputs } from '@/features/editor/ui/properties/inputs/ProgramInputs';
import { renderWithDoc } from '../../../../_test-utils';

afterEach(cleanup);

type Values = Record<string, ProgramKnobValue>;

function numberSpec(extra: Partial<ProgramInputSpec> = {}): ProgramInputSpec {
  return {
    name: 'amount',
    label: 'Amount',
    type: 'number',
    min: 0,
    max: 100,
    step: 1,
    default: 10,
    ...extra,
  };
}

async function show(specs: ProgramInputSpec[], values: Values) {
  const onChange = vi.fn();
  const result = await renderWithDoc(
    <ProgramInputs specs={specs} values={values} onChange={onChange} />,
  );
  return { ...result, onChange };
}

describe('ProgramInputs', () => {
  it('clamps a typed number to the spec range and shows its unit', async () => {
    const spec = numberSpec({ unit: 'px' });
    const { user, onChange } = await show([spec], { amount: 10 });
    expect(screen.getByText('px')).toBeTruthy();
    const input = screen.getByLabelText('Amount');
    await user.click(input);
    await user.clear(input);
    await user.type(input, '250{Enter}');
    expect(onChange).toHaveBeenLastCalledWith(spec, 100);
  });

  it('shows Mixed for a mixed number', async () => {
    await show([numberSpec()], { amount: MIXED });
    expect(screen.getByPlaceholderText('Mixed')).toBeTruthy();
  });

  it('emits a boolean from a toggle and shows mixed state', async () => {
    const spec: ProgramInputSpec = {
      name: 'on',
      label: 'Enabled',
      type: 'toggle',
      default: false,
    };
    const { user, onChange } = await show([spec], { on: false });
    await user.click(screen.getByRole('checkbox', { name: 'Enabled' }));
    expect(onChange).toHaveBeenCalledWith(spec, true);
    cleanup();
    await show([spec], { on: MIXED });
    expect(
      screen
        .getByRole('checkbox', { name: 'Enabled' })
        .getAttribute('aria-checked'),
    ).toBe('mixed');
  });

  it('renders three options as a segmented control and six as a select', async () => {
    const opts = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ label: `Opt ${i}`, value: i }));
    const three: ProgramInputSpec = {
      name: 'mode',
      label: 'Mode',
      type: 'choice',
      options: opts(3),
      default: 0,
    };
    const { user, onChange } = await show([three], { mode: 0 });
    await user.click(screen.getByRole('button', { name: 'Opt 2' }));
    expect(onChange).toHaveBeenCalledWith(three, 2);
    cleanup();
    const six: ProgramInputSpec = { ...three, options: opts(6) };
    const second = await show([six], { mode: 0 });
    expect(screen.queryByRole('button', { name: 'Opt 2' })).toBeNull();
    await second.user.click(screen.getByRole('combobox', { name: 'Mode' }));
    await second.user.click(screen.getByRole('option', { name: 'Opt 4' }));
    expect(second.onChange).toHaveBeenCalledWith(six, 4);
  });

  it('shows an empty select with a Mixed placeholder', async () => {
    const options = Array.from({ length: 6 }, (_, i) => ({
      label: `Opt ${i}`,
      value: i,
    }));
    await show(
      [{ name: 'm', label: 'Mode', type: 'choice', options, default: 0 }],
      {
        m: MIXED,
      },
    );
    expect(
      screen.getByRole('combobox', { name: 'Mode' }).textContent,
    ).toContain('Mixed');
  });

  it('edits a point as X and Y percent of a 0..1 value', async () => {
    const spec: ProgramInputSpec = {
      name: 'center',
      label: 'Center',
      type: 'point',
      default: [0.5, 0.5],
    };
    const { user, onChange } = await show([spec], { center: [0.2, 0.8] });
    const x = screen.getByLabelText('X');
    const y = screen.getByLabelText('Y');
    expect((y as HTMLInputElement).value).toBe('80');
    await user.click(x);
    await user.clear(x);
    await user.type(x, '50{Enter}');
    expect(onChange).toHaveBeenLastCalledWith(spec, [0.5, 0.8]);
  });

  it('emits straight RGBA 0..1 from a color input', async () => {
    const spec: ProgramInputSpec = {
      name: 'tint',
      label: 'Tint',
      type: 'color',
      default: [1, 0, 0, 1],
    };
    const { user, onChange } = await show([spec], { tint: [1, 0, 0, 1] });
    const hex = screen.getByRole('textbox', { name: 'Hex color: Tint' });
    await user.click(hex);
    await user.clear(hex);
    await user.type(hex, '#0000ff{Enter}');
    const [, value] = onChange.mock.calls.at(-1)!;
    expect(value.map((c: number) => Math.round(c * 100) / 100)).toEqual([
      0, 0, 1, 1,
    ]);
  });

  it('renders a group heading once before its first input', async () => {
    const specs = [
      numberSpec({ name: 'a', label: 'A', group: 'Motion' }),
      numberSpec({ name: 'b', label: 'B', group: 'Motion' }),
      numberSpec({ name: 'c', label: 'C' }),
    ];
    await show(specs, { a: 1, b: 2, c: 3 });
    expect(screen.getAllByText('Motion')).toHaveLength(1);
  });

  it('describes the focused control, not a wrapper', async () => {
    const describe = (el: HTMLElement) =>
      (el.getAttribute('aria-describedby') ?? '')
        .split(' ')
        .map((id) => document.getElementById(id)?.textContent)
        .join(' ');
    const options = Array.from({ length: 6 }, (_, i) => ({
      label: `Opt ${i}`,
      value: i,
    }));
    await show(
      [
        numberSpec({ description: 'Number help' }),
        {
          name: 'on',
          label: 'Enabled',
          type: 'toggle',
          default: false,
          description: 'Toggle help',
        },
        {
          name: 'm',
          label: 'Mode',
          type: 'choice',
          options,
          default: 0,
          description: 'Choice help',
        },
        {
          name: 'p',
          label: 'Center',
          type: 'point',
          default: [0.5, 0.5],
          description: 'Point help',
        },
      ],
      { amount: 5, on: false, m: 0, p: [0.5, 0.5] },
    );
    expect(describe(screen.getByLabelText('Amount'))).toBe('Number help');
    expect(describe(screen.getByLabelText('Enabled'))).toBe('Toggle help');
    expect(describe(screen.getByLabelText('Mode'))).toBe('Choice help');
    expect(describe(screen.getByLabelText('X'))).toBe('Point help');
    expect(describe(screen.getByLabelText('Y'))).toBe('Point help');
  });

  it('shows a mixed point per axis and emits only the edited axis', async () => {
    const spec: ProgramInputSpec = {
      name: 'center',
      label: 'Center',
      type: 'point',
      default: [0.25, 0.75],
    };
    const { user, onChange } = await show([spec], {
      center: [MIXED, 0.7],
    });
    const x = screen.getByLabelText('X') as HTMLInputElement;
    const y = screen.getByLabelText('Y') as HTMLInputElement;
    expect(x.placeholder).toBe('Mixed');
    expect(x.value).toBe('');
    expect(y.value).toBe('70');
    await user.click(x);
    await user.type(x, '50{Enter}');
    expect(onChange).toHaveBeenLastCalledWith(spec, { axis: 0, value: 0.5 });
  });

  it('shows both axes Mixed for a wholly mixed point', async () => {
    const spec: ProgramInputSpec = {
      name: 'center',
      label: 'Center',
      type: 'point',
      default: [0.25, 0.75],
    };
    const { user, onChange } = await show([spec], { center: MIXED });
    expect((screen.getByLabelText('Y') as HTMLInputElement).placeholder).toBe(
      'Mixed',
    );
    const x = screen.getByLabelText('X');
    await user.click(x);
    await user.type(x, '50{Enter}');
    expect(onChange).toHaveBeenLastCalledWith(spec, { axis: 0, value: 0.5 });
  });
});
