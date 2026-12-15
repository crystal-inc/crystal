import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LegalBackButton } from '../../src/components/legal-back-button';

const router = vi.hoisted(() => ({ back: vi.fn(), push: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => router }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  router.back.mockReset();
  router.push.mockReset();
});

describe('LegalBackButton', () => {
  it.each([
    { history: 3, back: 1, home: 0 },
    { history: 1, back: 0, home: 1 },
  ])(
    'with $history history entries goes back $back time(s) and home $home time(s)',
    async ({ history, back, home }) => {
      vi.spyOn(window.history, 'length', 'get').mockReturnValue(history);
      render(<LegalBackButton />);

      await userEvent.click(screen.getByRole('button', { name: 'Go back' }));

      expect(router.back).toHaveBeenCalledTimes(back);
      expect(router.push.mock.calls).toEqual(home ? [['/']] : []);
    },
  );
});
