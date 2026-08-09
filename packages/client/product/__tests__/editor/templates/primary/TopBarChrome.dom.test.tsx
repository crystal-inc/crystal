import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import { TopBarPages } from '@/features/editor/templates/primary/TopBarPages';
import { TopBarResources } from '@/features/editor/templates/primary/TopBarResources';

const primaryNav = vi.hoisted(() => ({
  view: 'file',
  setView: vi.fn(),
}));

vi.mock('@/features/editor/templates/primary/PrimaryNavContext', () => ({
  usePrimaryNav: () => primaryNav,
}));

afterEach(() => {
  cleanup();
  primaryNav.view = 'file';
  vi.clearAllMocks();
});

describe('primary editor top-bar chrome', () => {
  it('renders active and editing pages as the same quiet layered segment', async () => {
    const { user } = await renderWithDoc(<TopBarPages />);

    await user.click(screen.getByRole('tab', { name: 'Page 1' }));

    const activePage = screen.getByRole('tab', { selected: true });

    expect(activePage.classList.contains('h-[28px]')).toBe(true);
    expect(activePage.classList.contains('rounded-[10px]')).toBe(true);
    expect(
      activePage.classList.contains('bg-[var(--page-tab-active-bg)]'),
    ).toBe(true);
    expect(
      activePage.classList.contains(
        'shadow-[inset_0_0_0_1px_var(--page-tab-active-edge),0_1px_2px_var(--page-tab-active-shadow)]',
      ),
    ).toBe(true);
    expect(activePage.classList.contains('active:scale-95')).toBe(false);

    await user.dblClick(activePage);

    const pageName = screen.getByRole('textbox', { name: 'Page name' });

    expect(pageName.parentElement?.classList.contains('h-[28px]')).toBe(true);
    expect(pageName.classList.contains('rounded-[10px]')).toBe(true);
    expect(pageName.classList.contains('bg-[var(--page-tab-active-bg)]')).toBe(
      true,
    );
    expect(
      pageName.classList.contains(
        'shadow-[inset_0_0_0_1px_var(--page-tab-active-edge),0_1px_2px_var(--page-tab-active-shadow)]',
      ),
    ).toBe(true);
  });

  it('renders nothing while no view is surfaced at window level', () => {
    // Variables switches what the panel SHOWS, so it lives in the panel's own
    // nav; Assets and Plugins do not ship. An empty cluster must collapse
    // rather than hold its place in the trailing row's layout.
    const { container } = render(<TopBarResources />);

    expect(container.firstChild).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
