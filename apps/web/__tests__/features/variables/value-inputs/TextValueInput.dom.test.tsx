import { describe, expect, it, vi, afterEach } from 'vitest';
import React, { useState, type ReactNode } from 'react';
import { screen, cleanup } from '@testing-library/react';
import type { AnyVariableValue } from '@repo/engine/variables';
import { TextValueInput } from '@/features/variables/manager/components/value-inputs/TextValueInput';
import { renderWithDoc } from '../../../_test-utils';

/**
 * Mirrors the EditVariableModal flow: the parent owns `value`, passes it to
 * the input, updates state on each onChange. The visible `<output>` mirrors
 * the persisted source so we can assert what was committed.
 */
function Harness({
  initial,
  onChangeSpy,
  label = 'Value',
}: {
  initial: AnyVariableValue;
  onChangeSpy?: (v: AnyVariableValue) => void;
  label?: string;
}): ReactNode {
  const [value, setValue] = useState<AnyVariableValue>(initial);
  return (
    <>
      <label>
        {label}
        <TextValueInput
          value={value}
          onChange={(v) => {
            setValue(v);
            onChangeSpy?.(v);
          }}
          variableType={value.type}
          numeric
        />
      </label>
      <output>{(value as { source: string }).source}</output>
    </>
  );
}

describe('TextValueInput — sizing/dimension persistence', () => {
  afterEach(() => cleanup());

  it('typing "10" and pressing Enter saves source="10"', async () => {
    const onChange = vi.fn();
    const { user } = await renderWithDoc(
      <Harness initial={{ type: 'sizing', source: '0' }} onChangeSpy={onChange} />,
    );

    const input = screen.getByLabelText('Value');
    await user.clear(input);
    await user.type(input, '10');
    await user.keyboard('{Enter}');

    expect(onChange.mock.calls.at(-1)?.[0]).toEqual({ type: 'sizing', source: '10' });
    expect(screen.getByRole('status').textContent).toBe('10');
  });

  it('typing "10px" and pressing Enter saves source="10px"', async () => {
    const onChange = vi.fn();
    const { user } = await renderWithDoc(
      <Harness initial={{ type: 'sizing', source: '0' }} onChangeSpy={onChange} />,
    );

    const input = screen.getByLabelText('Value');
    await user.clear(input);
    await user.type(input, '10px');
    await user.keyboard('{Enter}');

    expect(onChange.mock.calls.at(-1)?.[0]).toEqual({ type: 'sizing', source: '10px' });
    expect(screen.getByRole('status').textContent).toBe('10px');
  });

  it('typing "1rem" and pressing Enter saves source="1rem"', async () => {
    const onChange = vi.fn();
    const { user } = await renderWithDoc(
      <Harness initial={{ type: 'sizing', source: '0' }} onChangeSpy={onChange} />,
    );

    const input = screen.getByLabelText('Value');
    await user.clear(input);
    await user.type(input, '1rem');
    await user.keyboard('{Enter}');

    expect(onChange.mock.calls.at(-1)?.[0]).toEqual({ type: 'sizing', source: '1rem' });
  });

  it('clearing the field commits source="0" (numeric fallback)', async () => {
    const onChange = vi.fn();
    const { user } = await renderWithDoc(
      <Harness initial={{ type: 'sizing', source: '5' }} onChangeSpy={onChange} />,
    );

    const input = screen.getByLabelText('Value');
    await user.clear(input);
    await user.keyboard('{Enter}');

    expect(onChange.mock.calls.at(-1)?.[0]).toEqual({ type: 'sizing', source: '0' });
  });
});
