import type { ReactNode } from 'react';
import { expect, it, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Input } from '../../src/inputs/Input';

afterEach(cleanup);

it('shows the regular or mixed value and opens details only for a focused mixed field with details', async () => {
  const user = userEvent.setup();
  const field = (value: number, mixed: boolean, mixedDetails?: ReactNode) => (
    <Input.Provider
      value={value}
      mixed={mixed}
      mixedDetails={mixedDetails}
      onChange={() => {}}
    >
      <Input.Root>
        <Input.Value aria-label='X' />
      </Input.Root>
    </Input.Provider>
  );
  const { rerender } = render(field(42, false));
  const regular = screen.getByLabelText<HTMLInputElement>('X');
  expect(regular.value).toBe('42');
  expect(regular.placeholder).toBe('');

  rerender(field(0, true));
  const mixed = screen.getByLabelText<HTMLInputElement>('X');
  expect(mixed.value).toBe('');
  expect(mixed.placeholder).toBe('Mixed');
  await user.click(mixed);
  expect(document.activeElement).toBe(mixed);
  expect(screen.queryByRole('dialog', { hidden: true })).toBeNull();

  await user.tab();
  expect(document.activeElement).not.toBe(mixed);
  rerender(field(0, true, <div>per-node details here</div>));
  expect(screen.getByLabelText('X')).toBe(mixed);
  expect(screen.queryByText('per-node details here')).toBeNull();
  await user.click(mixed);
  const details = await screen.findByText('per-node details here');
  expect(screen.getByRole('dialog', { hidden: true }).contains(details)).toBe(
    true,
  );
  expect(document.activeElement).toBe(mixed);
});
