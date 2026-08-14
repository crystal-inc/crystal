import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VariablePicker } from '@/features/variables/picker/components/VariablePicker';

vi.mock('@/features/variables/picker/hooks/usePickerFilter', () => ({
  usePickerFilter: () => ({ groups: [], search: '', setSearch: vi.fn() }),
}));

afterEach(cleanup);

describe('VariablePicker Property source entry', () => {
  it.each([
    ['Font Family', 'fontFamily'],
    ['Font Weight', 'fontWeight'],
    ['Text Case', 'textCase'],
    ['Text Decoration', 'textDecoration'],
  ] as const)(
    'submits a typed source for %s from the user-facing picker',
    async (_label, field) => {
      const user = userEvent.setup();
      const onSourceCommit = vi.fn();
      render(
        <VariablePicker
          target={{ kind: 'text', field }}
          anchorRect={new DOMRect(0, 0, 20, 20)}
          onBind={vi.fn()}
          onSourceCommit={onSourceCommit}
          onDetach={vi.fn()}
          onClose={vi.fn()}
        />,
      );

      fireEvent.change(screen.getByLabelText('Property source'), {
        target: { value: `{text.${field}}` },
      });
      await user.click(screen.getByRole('button', { name: 'Apply' }));

      expect(onSourceCommit).toHaveBeenCalledWith(`{text.${field}}`);
    },
  );
});
