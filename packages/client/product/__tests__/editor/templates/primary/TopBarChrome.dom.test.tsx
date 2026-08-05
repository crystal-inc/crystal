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
  it('renders the active and editing page as a borderless grey toolbar control without a shadow', async () => {
    const { user } = await renderWithDoc(<TopBarPages />);

    await user.click(screen.getByRole('tab', { name: 'Page 1' }));

    const activePage = screen.getByRole('tab', { selected: true });

    expect(activePage.classList.contains('h-[28px]')).toBe(true);
    expect(
      activePage.classList.contains('bg-[var(--app-toolbar-active-bg)]'),
    ).toBe(true);
    expect(activePage.classList.contains('border')).toBe(false);
    expect(activePage.classList.contains('border-border')).toBe(false);
    expect(activePage.classList.contains('rounded-xl')).toBe(true);
    expect(activePage.classList.contains('rounded-md')).toBe(false);
    expect(activePage.style.boxShadow).toBe('');

    await user.dblClick(activePage);

    const pageName = screen.getByRole('textbox', { name: 'Page name' });

    expect(pageName.parentElement?.classList.contains('h-[28px]')).toBe(true);
    expect(
      pageName.classList.contains('bg-[var(--app-toolbar-active-bg)]'),
    ).toBe(true);
    expect(pageName.classList.contains('border-0')).toBe(true);
    expect(pageName.classList.contains('border-border')).toBe(false);
    expect(pageName.classList.contains('rounded-xl')).toBe(true);
    expect(pageName.classList.contains('rounded-md')).toBe(false);
    expect(pageName.style.boxShadow).toBe('');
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
