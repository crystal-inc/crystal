import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceCard, WorkspaceGrid } from '@/features/workspace-dashboard';
import { workspace } from './collectionPageTestUtils';

vi.mock('@/features/workspace-dashboard/workspace-collection/workspace-card/useWorkspacePreviewVisibility', () => ({
  useWorkspacePreviewVisibility: () => ({
    preview: undefined,
    targetRef: { current: null },
  }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('WorkspaceCard', () => {
  it('composes an accessible editor link and optional card action slot', async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    render(
      <WorkspaceGrid aria-label='Test workspaces'>
        <WorkspaceCard
          workspace={workspace('linked-workspace', 'Linked workspace')}
          onNavigate={onNavigate}
        >
          <button type='button'>Card actions</button>
        </WorkspaceCard>
      </WorkspaceGrid>,
    );

    const link = screen.getByRole('link', {
      name: 'Open Linked workspace, Draft',
    });
    expect(link.getAttribute('href')).toBe('/editor/linked-workspace');
    expect(screen.getByRole('button', { name: 'Card actions' })).toBeTruthy();
    await user.click(link);
    expect(onNavigate).toHaveBeenCalledWith('linked-workspace');
    onNavigate.mockClear();
    link.addEventListener('click', (event) => event.preventDefault(), {
      once: true,
    });
    fireEvent.click(link, { metaKey: true });
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('uses the generated fallback when no preview is available', () => {
    const view = render(
      <WorkspaceGrid aria-label='Test workspaces'>
        <WorkspaceCard
          workspace={workspace('thumbnail-workspace', 'Lost thumbnail')}
          onNavigate={vi.fn()}
        />
      </WorkspaceGrid>,
    );
    expect(view.container.querySelector('img')).toBeNull();
    expect(screen.getByText('L')).toBeTruthy();
  });
});
