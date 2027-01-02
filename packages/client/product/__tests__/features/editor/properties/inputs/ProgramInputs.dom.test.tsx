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
  it('shows grouped values and clamps a typed number to the program range', async () => {
    const spec = numberSpec({ unit: 'px', group: 'Motion' });
    const bias = numberSpec({ name: 'bias', label: 'Bias', group: 'Motion' });
    const extra = numberSpec({ name: 'extra', label: 'Extra' });
    const { user, onChange } = await show([spec, bias, extra], {
      amount: 10,
      bias: MIXED,
      extra: 3,
    });
    expect(screen.getByText('10px')).toBeTruthy();
    expect(screen.getAllByText('Motion')).toHaveLength(1);
    expect(screen.getByPlaceholderText('Mixed')).toBe(
      screen.getByLabelText('Bias'),
    );
    const input = screen.getByLabelText('Amount');
    await user.click(input);
    await user.clear(input);
    await user.type(input, '250{Enter}');
    expect(onChange).toHaveBeenLastCalledWith(spec, 100);
  });

  it.each([1, 5, 0.1, undefined])(
    'keeps a typed number whatever the step, here %s',
    async (step) => {
      const spec = numberSpec({ step });
      const { user, onChange, rerender } = await show([spec], { amount: 10 });
      const input = screen.getByLabelText('Amount');
      await user.click(input);
      await user.clear(input);
      await user.type(input, '7.25{Enter}');
      expect(onChange).toHaveBeenLastCalledWith(spec, 7.25);
      rerender(
        <ProgramInputs
          specs={[spec]}
          values={{ amount: 7.25 }}
          onChange={onChange}
        />,
      );
      expect(screen.getByLabelText('Amount')).toHaveProperty('value', '7.25');
    },
  );

  it('emits a boolean from a toggle and shows mixed state', async () => {
    const spec: ProgramInputSpec = {
      name: 'on',
      label: 'Enabled',
      type: 'toggle',
      default: false,
    };
    const { user, onChange, rerender } = await show([spec], { on: false });
    await user.click(screen.getByRole('checkbox', { name: 'Enabled' }));
    expect(onChange).toHaveBeenCalledWith(spec, true);
    rerender(
      <ProgramInputs
        specs={[spec]}
        values={{ on: MIXED }}
        onChange={onChange}
      />,
    );
    expect(
      screen
        .getByRole('checkbox', { name: 'Enabled' })
        .getAttribute('aria-checked'),
    ).toBe('mixed');
  });

  it('edits short and long choices and exposes the mixed select prompt', async () => {
    const opts = (n: number, label: string) =>
      Array.from({ length: n }, (_, i) => ({
        label: `${label} ${i}`,
        value: i,
      }));
    const three: ProgramInputSpec = {
      name: 'short',
      label: 'Short mode',
      type: 'choice',
      options: opts(3, 'Short'),
      default: 0,
    };
    const six: ProgramInputSpec = {
      ...three,
      name: 'mode',
      label: 'Mode',
      options: opts(6, 'Opt'),
    };
    const { user, onChange, rerender } = await show([three, six], {
      short: 0,
      mode: 0,
    });
    await user.click(screen.getByRole('button', { name: 'Short 2' }));
    expect(onChange).toHaveBeenLastCalledWith(three, 2);

    expect(screen.queryByRole('button', { name: 'Opt 2' })).toBeNull();
    await user.click(screen.getByRole('combobox', { name: 'Mode' }));
    await user.click(screen.getByRole('option', { name: 'Opt 4' }));
    expect(onChange).toHaveBeenLastCalledWith(six, 4);

    rerender(
      <ProgramInputs
        specs={[three, six]}
        values={{ short: 0, mode: MIXED }}
        onChange={onChange}
      />,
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
    const { user, onChange, rerender } = await show([spec], {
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

    onChange.mockClear();
    rerender(
      <ProgramInputs
        key='wholly-mixed'
        specs={[spec]}
        values={{ center: MIXED }}
        onChange={onChange}
      />,
    );
    const mixedX = screen.getByLabelText('X') as HTMLInputElement;
    expect(mixedX.placeholder).toBe('Mixed');
    expect((screen.getByLabelText('Y') as HTMLInputElement).placeholder).toBe(
      'Mixed',
    );
    await user.click(mixedX);
    await user.type(mixedX, '50{Enter}');
    expect(onChange).toHaveBeenLastCalledWith(spec, { axis: 0, value: 0.5 });
  });
});
