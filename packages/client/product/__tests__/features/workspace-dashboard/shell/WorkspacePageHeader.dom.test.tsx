import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { WorkspacePageHeader } from '@/features/workspace-dashboard/shell/WorkspacePageHeader';
import { APP_SHELL_BAR_HEIGHT } from '@/shared/app-shell';

describe('WorkspacePageHeader', () => {
  it('renders a composable semantic dashboard header at the shared bar height', () => {
    render(
      <WorkspacePageHeader
        aria-label='Project page header'
        className='bg-app-surface'
        data-surface='dashboard'
        style={{ color: 'rgb(1, 2, 3)', height: 999 }}
      >
        <nav aria-label='Breadcrumb'>
          <a href='/projects'>Projects</a>
          <span aria-hidden='true'>/</span>
          <strong>Launch</strong>
        </nav>
      </WorkspacePageHeader>,
    );

    const header = screen.getByRole('banner', {
      name: 'Project page header',
    });

    expect(header.tagName).toBe('HEADER');
    expect(header.style.height).toBe(`${APP_SHELL_BAR_HEIGHT}px`);
    expect(header.style.color).toBe('rgb(1, 2, 3)');
    expect(header.getAttribute('data-surface')).toBe('dashboard');
    expect(header.classList.contains('flex')).toBe(true);
    expect(header.classList.contains('shrink-0')).toBe(true);
    expect(header.classList.contains('items-center')).toBe(true);
    expect(header.classList.contains('px-6')).toBe(true);
    expect(header.classList.contains('bg-app-surface')).toBe(true);

    const breadcrumb = within(header).getByRole('navigation', {
      name: 'Breadcrumb',
    });
    expect(
      within(breadcrumb)
        .getByRole('link', { name: 'Projects' })
        .getAttribute('href'),
    ).toBe('/projects');
    expect(within(breadcrumb).getByText('Launch')).toBeTruthy();
  });
});
