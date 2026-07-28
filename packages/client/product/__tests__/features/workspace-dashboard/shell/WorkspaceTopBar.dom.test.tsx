import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTopBar } from '@/features/workspace-dashboard';
import { AppShell } from '@/shared/app-shell';

const back = vi.hoisted(() => vi.fn());
const forward = vi.hoisted(() => vi.fn());

vi.mock('@/navigation/RouterProvider', () => ({
  useNavigation: () => ({
    route: { screen: 'agent' },
    navigate: vi.fn(),
    back,
    forward,
  }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderTopBar() {
  return render(
    <AppShell.Provider
      state={{ leftCollapsed: false, rightCollapsed: false }}
      actions={{ toggleLeft: vi.fn(), toggleRight: vi.fn() }}
      meta={{}}
    >
      <WorkspaceTopBar />
    </AppShell.Provider>,
  );
}

describe('WorkspaceTopBar', () => {
  it('calls the injected host-backed history actions', async () => {
    const user = userEvent.setup();
    renderTopBar();

    await user.click(screen.getByRole('button', { name: 'Back' }));
    await user.click(screen.getByRole('button', { name: 'Forward' }));

    expect(back).toHaveBeenCalledOnce();
    expect(forward).toHaveBeenCalledOnce();
  });

  it('keeps a drag region separate from interactive titlebar buttons', () => {
    const { container } = renderTopBar();

    const titlebar = screen.getByRole('banner', {
      name: 'Workspace titlebar',
    });
    const dragRegion = container.querySelector<HTMLElement>(
      '[data-tauri-drag-region]',
    );
    const backButton = screen.getByRole('button', { name: 'Back' });
    const forwardButton = screen.getByRole('button', { name: 'Forward' });

    expect(titlebar.contains(dragRegion)).toBe(true);
    expect(dragRegion?.contains(backButton)).toBe(false);
    expect(dragRegion?.contains(forwardButton)).toBe(false);
    expect(backButton.hasAttribute('data-tauri-drag-region')).toBe(false);
    expect(forwardButton.hasAttribute('data-tauri-drag-region')).toBe(false);
  });
});
