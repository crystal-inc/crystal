import { describe, expect, it, vi, afterEach } from 'vitest';
import { useState, type ReactNode } from 'react';
import { screen, cleanup } from '@testing-library/react';
import type { TokenValue } from '@repo/engine/tokens';
import { TextValueInput } from '@/features/tokens/shared/components/value-inputs/TextValueInput';
import { renderWithDoc } from '../../../_test-utils';

/**
 * Mirrors the Token editor flow: the parent owns `value`, passes it to
 * the input, updates state on each onChange. The visible `<output>` mirrors
 * the persisted source so we can assert what was committed.
 */
function Harness({
  initial,
  onChangeSpy,
  label = 'Value',
}: {
  initial: TokenValue;
  onChangeSpy?: (v: TokenValue) => void;
  label?: string;
}): ReactNode {
  const [value, setValue] = useState<TokenValue>(initial);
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
          tokenType={value.type}
          numeric
        />
      </label>
      <output>{(value as { source: string }).source}</output>
    </>
  );
}

describe('TextValueInput — sizing/dimension persistence', () => {
  afterEach(() => cleanup());

  it('commits numeric, pixel and relative sizing sources unchanged with Enter', async () => {
    const onChange = vi.fn();
    const { user } = await renderWithDoc(
      <Harness
        initial={{ type: 'sizing', source: '0' }}
        onChangeSpy={onChange}
      />,
    );

    const input = screen.getByLabelText('Value');
    for (const source of ['10', '10px', '1rem']) {
      onChange.mockClear();
      await user.clear(input);
      await user.type(input, source);
      await user.keyboard('{Enter}');

      expect(onChange.mock.calls.at(-1)?.[0]).toEqual({
        type: 'sizing',
        source,
      });
      expect(screen.getByRole('status').textContent).toBe(source);
    }
  });

  // A cleared field commits EMPTY. It used to fall back to '0' — a number
  // nobody chose, indistinguishable from one somebody did. The form refuses to
  // save an empty value, so the emptiness is a question, not a stored source.
  it('clearing the field commits an empty source, not a 0 nobody typed', async () => {
    const onChange = vi.fn();
    const { user } = await renderWithDoc(
      <Harness
        initial={{ type: 'sizing', source: '5' }}
        onChangeSpy={onChange}
      />,
    );

    const input = screen.getByLabelText('Value');
    await user.clear(input);
    await user.keyboard('{Enter}');

    expect(onChange.mock.calls.at(-1)?.[0]).toEqual({
      type: 'sizing',
      source: '',
    });
  });
});
