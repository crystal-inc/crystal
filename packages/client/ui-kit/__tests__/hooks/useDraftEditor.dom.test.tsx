import { describe, expect, it, afterEach, vi } from 'vitest';
import React, { useState } from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  useDraftEditor,
  type ParseResult,
} from '../../src/hooks/useDraftEditor';

interface FixtureProps {
  value: number;
  onCommit: (n: number) => void;
}

/** Fixture: controlled integer field. Parses non-negative integers; anything else errors. */
function NumberInput({ value, onCommit }: FixtureProps) {
  const { error, bindings } = useDraftEditor<number, number>({
    external: value,
    format: (n) => String(n),
    parse: (s): ParseResult<number> => {
      const n = Number(s);
      if (!Number.isFinite(n))
        return { ok: false, error: `Not a number: ${s}` };
      if (n < 0) return { ok: false, error: 'Must be non-negative' };
      return { ok: true, value: n };
    },
    onCommit,
  });

  return (
    <input
      aria-label='number'
      title={error ?? 'enter a non-negative integer'}
      aria-invalid={error !== null || undefined}
      {...bindings}
    />
  );
}

/** Stateful host that owns the external value and forwards updates. */
function ControlledHost({
  initial,
  onCommit,
}: {
  initial: number;
  onCommit?: (n: number) => void;
}) {
  const [n, setN] = useState(initial);
  return (
    <>
      <NumberInput
        value={n}
        onCommit={(v) => {
          setN(v);
          onCommit?.(v);
        }}
      />
      <button onClick={() => setN(99)}>bump</button>
    </>
  );
}

describe('useDraftEditor', () => {
  afterEach(() => cleanup());

  it('commits valid drafts, exposes an invalid draft, then clears the error on correction', async () => {
    const onCommit = vi.fn();
    const user = userEvent.setup();
    render(<ControlledHost initial={10} onCommit={onCommit} />);

    const input = screen.getByLabelText('number') as HTMLInputElement;
    await user.click(input);
    await user.clear(input);
    await user.keyboard('42');
    await user.keyboard('{Enter}');
    expect(onCommit).toHaveBeenCalledExactlyOnceWith(42);
    expect(input.value).toBe('42');
    expect(input.getAttribute('aria-invalid')).toBeNull();
    onCommit.mockClear();

    await user.click(input);
    await user.clear(input);
    await user.keyboard('abc');
    await user.keyboard('{Enter}');
    expect(onCommit).not.toHaveBeenCalled();
    expect(input.value).toBe('abc');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('title')).toMatch(/Not a number/);

    await user.click(input);
    await user.clear(input);
    expect(input.getAttribute('aria-invalid')).toBeNull();
    await user.keyboard('5');
    await user.keyboard('{Enter}');
    expect(onCommit).toHaveBeenCalledExactlyOnceWith(5);
    expect(input.value).toBe('5');
    expect(input.getAttribute('aria-invalid')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'bump' }));
    expect(input.value).toBe('99');
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it('follows an idle external update and Escape reverts to that value', async () => {
    const onCommit = vi.fn();
    const user = userEvent.setup();
    render(<ControlledHost initial={10} onCommit={onCommit} />);

    const input = screen.getByLabelText('number') as HTMLInputElement;
    expect(input.value).toBe('10');
    await user.click(screen.getByRole('button', { name: 'bump' }));
    expect(input.value).toBe('99');

    await user.click(input);
    await user.clear(input);
    await user.keyboard('71');
    await user.keyboard('{Escape}');
    expect(input.value).toBe('99');
    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(onCommit).not.toHaveBeenCalled();
  });
});
