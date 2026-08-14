import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import { TopBarPages } from '@/features/editor/templates/primary/TopBarPages';
import { TopBarPlay } from '@/features/editor/templates/primary/TopBarPlay';
import { TopBarResources } from '@/features/editor/templates/primary/TopBarResources';
import { PageTabWorkSurfaceBridge } from '@/features/editor/templates/primary/page-tabs/PageTabWorkSurfaceBridge';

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
  it('uses the compact titlebar action metric for preview', () => {
    render(<TopBarPlay />);

    const play = screen.getByRole('button', { name: 'Play preview' });
    const icon = play.querySelector('svg');

    expect(play.classList.contains('size-7')).toBe(true);
    expect(play.classList.contains('rounded-[9px]')).toBe(true);
    expect(icon?.getAttribute('width')).toBe('14');
    expect(icon?.getAttribute('height')).toBe('14');
    expect(icon?.getAttribute('fill')).toBe('currentColor');
  });

  it('renders active and editing pages as the same quiet layered segment', async () => {
    const { user } = await renderWithDoc(
      <PageTabWorkSurfaceBridge canvasColor='#fafafa'>
        <TopBarPages />
      </PageTabWorkSurfaceBridge>,
    );

    await user.click(screen.getByRole('tab', { name: 'Page 1' }));

    const activePage = screen.getByRole('tab', { selected: true });

    expect(activePage.classList.contains('h-[28px]')).toBe(true);
    expect(activePage.classList.contains('rounded-[10px]')).toBe(true);
    expect(
      activePage.classList.contains('bg-[var(--page-tab-active-bg)]'),
    ).toBe(true);
    expect(
      activePage.classList.contains(
        'shadow-[inset_0_0_0_1px_var(--page-tab-active-edge)]',
      ),
    ).toBe(true);
    expect(activePage.classList.contains('active:scale-95')).toBe(false);
    expect(
      activePage.classList.contains(
        'focus-visible:ring-[var(--page-strip-feedback)]',
      ),
    ).toBe(true);

    await user.dblClick(activePage);

    const pageName = screen.getByRole('textbox', { name: 'Page name' });
    const editingSurface = pageName.parentElement;

    expect(editingSurface?.classList.contains('h-[28px]')).toBe(true);
    expect(pageName.classList.contains('rounded-[10px]')).toBe(true);
    expect(
      editingSurface?.classList.contains('bg-[var(--page-tab-active-bg)]'),
    ).toBe(true);
    expect(
      editingSurface?.classList.contains(
        'shadow-[inset_0_0_0_1px_var(--page-tab-active-edge)]',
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
