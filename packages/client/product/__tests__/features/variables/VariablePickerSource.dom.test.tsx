import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VariablePicker } from '@/features/variables/picker/components/VariablePicker';
import { renderWithDoc } from '../../_test-utils';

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
      const onSourceCommit = vi.fn();
      const { user } = await renderWithDoc(
        <VariablePicker
          target={{ kind: 'text', field }}
          anchorRect={new DOMRect(0, 0, 20, 20)}
          onBind={vi.fn()}
          onSourceCommit={onSourceCommit}
          onDetach={vi.fn()}
          onClose={vi.fn()}
        />,
        {},
      );

      await user.type(
        screen.getByLabelText('Property source'),
        `{{text.${field}}`,
      );
      await user.click(screen.getByRole('button', { name: 'Apply' }));

      expect(onSourceCommit).toHaveBeenCalledWith(`{text.${field}}`);
    },
  );
});
