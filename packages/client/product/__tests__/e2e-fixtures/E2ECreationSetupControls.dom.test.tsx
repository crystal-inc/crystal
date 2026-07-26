import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/features/editor/core/stores/viewport', () => ({
  useViewportStore: {
    getState: () => ({ setViewport: vi.fn() }),
  },
}));

import { E2ECreationSetupControls } from '@/features/e2e-fixtures/E2ECreationSetupControls';

afterEach(cleanup);

describe('E2ECreationSetupControls', () => {
  it.each([
    ['E2E viewport x', 'Focus E2E viewport x'],
    [
      'E2E pending clipboard text',
      'Focus E2E pending clipboard text',
    ],
  ])(
    'focuses %s through its semantic test control',
    async (inputName, controlName) => {
      const user = userEvent.setup();
      render(<E2ECreationSetupControls />);

      const input = screen.getByLabelText(inputName);
      expect(document.activeElement).not.toBe(input);

      await user.click(screen.getByRole('button', { name: controlName }));

      expect(document.activeElement).toBe(input);
    },
  );
});
