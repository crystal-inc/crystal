import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { renderWithRouter } from '@test/_helpers/renderWithRouter';
import { ModernBenchLauncher } from '@/features/editor/bench/ModernBenchLauncher';

vi.mock('@/features/auth/core/hooks/useSession', () => ({
  useSession: () => ({
    status: 'authenticated',
    principal: { userId: 'user1', sessionId: 's1', email: 'a@b.c', roles: [] },
  }),
}));

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

it.each([
  ['Modern · 1k', 'modern-1k'],
  ['Modern · 10k', 'modern-10k'],
  ['Modern · 100k', 'modern-100k'],
  ['Effects · 2k', 'effects-2k'],
  ['Backdrop blur · 500', 'effects-backdrop-500'],
])(
  "opens %s as the account's own Performance workspace",
  async (name, sceneId) => {
    const user = userEvent.setup();
    renderWithRouter(<ModernBenchLauncher />);
    await user.click(screen.getByRole('button', { name }));
    expect(window.location.pathname).toBe(`/editor/bench-${sceneId}-user1`);
  },
);
