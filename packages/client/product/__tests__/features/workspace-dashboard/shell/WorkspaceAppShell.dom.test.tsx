import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceAppShell } from '@/features/workspace-dashboard';
import {
  APP_SHELL_STORAGE_KEYS,
  AppShell,
  WORK_SURFACE_CORNER_RADIUS,
  RIGHT_PANEL_OFFSET,
  RIGHT_PANEL_WIDTH,
  SIDEBAR_WIDTH,
  TRAFFIC_LIGHT_RESERVE,
} from '@/shared/app-shell';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function DashboardShell() {
  return (
    <WorkspaceAppShell
      sidebar={
        <>
          <AppShell.PanelToggle side='left' />
          <nav aria-label='Workspace'>Navigation</nav>
        </>
      }
      titlebar={
        <AppShell.TopBar aria-label='Workspace titlebar'>
          Titlebar
        </AppShell.TopBar>
      }
    >
      <h1>Agent</h1>
    </WorkspaceAppShell>
  );
}

describe('WorkspaceAppShell', () => {
  it('composes one shared-color work surface in Main and behind AI history', () => {
    render(<DashboardShell />);

    const shell = screen.getByRole('region', { name: 'Workspace dashboard' });
    const main = screen.getByRole('main');
    const mainSurface =
      main.querySelector<HTMLElement>('[data-work-surface]');
    const left = screen.getByRole('complementary', {
      name: 'Workspace navigation',
    });
    const right = screen.getByRole('complementary', { name: 'AI history' });
    const rightSurface =
      right.querySelector<HTMLElement>('[data-work-surface]');

    expect(mainSurface).not.toBeNull();
    expect(mainSurface?.parentElement).toBe(main);
    expect(mainSurface && getComputedStyle(mainSurface).backgroundColor).toBe(
      'rgb(252, 252, 252)',
    );
    expect(mainSurface?.style.borderTopLeftRadius).toBe(
      `${WORK_SURFACE_CORNER_RADIUS}px`,
    );
    expect(mainSurface?.classList.contains('overflow-hidden')).toBe(true);

    expect(rightSurface).not.toBeNull();
    expect(rightSurface?.parentElement).toBe(right);
    expect(rightSurface && getComputedStyle(rightSurface).backgroundColor).toBe(
      'rgb(252, 252, 252)',
    );
    expect(right.style.gridRow).toBe('2');
    expect(right.querySelector('[data-tauri-drag-region]')).toBeNull();

    expect(shell.matches('[data-work-surface]')).toBe(false);
    expect(left.matches('[data-work-surface]')).toBe(false);
    expect(right.matches('[data-work-surface]')).toBe(false);
  });

  it('centers dashboard content in the Main track while both panels consume width', () => {
    render(<DashboardShell />);

    const shell = screen.getByRole('region', { name: 'Workspace dashboard' });
    const left = screen.getByRole('complementary', {
      name: 'Workspace navigation',
    });
    const main = screen.getByRole('main');
    const content = screen.getByRole('heading', {
      name: 'Agent',
    }).parentElement;
    const right = screen.getByRole('complementary', { name: 'AI history' });

    expect(shell.style.gridTemplateColumns).toBe('auto minmax(0, 1fr) auto');
    expect(left.style.width).toBe(`${SIDEBAR_WIDTH}px`);
    expect(left.style.gridColumn).toBe('1');
    expect(main.style.gridColumn).toBe('2');
    const panel = within(right).getByRole('separator').parentElement;
    expect(panel?.style.width).toBe(`${RIGHT_PANEL_WIDTH}px`);
    expect(right.style.width).toBe(
      `${Number.parseFloat(panel?.style.width ?? '0') + Number.parseFloat(panel?.style.right ?? '0')}px`,
    );
    expect(right.style.gridColumn).toBe('3');
    expect(right.style.gridRow).toBe('2');
    expect(panel?.style.top).toBe(`${RIGHT_PANEL_OFFSET}px`);
    expect(content?.style.alignItems).toBe('center');
    expect(content?.style.justifyContent).toBe('center');
  });

  it('keeps the complete floating history footprint inside its resized track', () => {
    render(<DashboardShell />);

    const right = screen.getByRole('complementary', { name: 'AI history' });
    const resizeHandle = within(right).getByRole('separator', {
      name: 'Resize panel',
    });
    const panel = resizeHandle.parentElement as HTMLElement;

    fireEvent.pointerDown(resizeHandle, { clientX: 300, pointerId: 1 });
    fireEvent.pointerMove(resizeHandle, { clientX: 240, pointerId: 1 });
    fireEvent.pointerUp(resizeHandle, { clientX: 240, pointerId: 1 });

    expect(panel.style.width).toBe('324px');
    expect(panel.style.right).toBe('12px');
    expect(right.style.width).toBe('336px');
  });

  it('keeps the complete history footprint in sync with keyboard resizing', async () => {
    const user = userEvent.setup();
    render(<DashboardShell />);

    const right = screen.getByRole('complementary', { name: 'AI history' });
    const resizeHandle = within(right).getByRole('separator', {
      name: 'Resize panel',
    });
    const panel = resizeHandle.parentElement as HTMLElement;
    resizeHandle.focus();

    await user.keyboard('{ArrowLeft}');

    expect(resizeHandle.getAttribute('aria-valuenow')).toBe('272');
    expect(panel.style.width).toBe('272px');
    expect(right.style.width).toBe('284px');
  });

  it('changes the available Main width without changing its centered content contract', async () => {
    const user = userEvent.setup();
    const { container } = render(<DashboardShell />);

    await user.click(screen.getByRole('button', { name: 'Hide sidebar' }));

    const collapsedLeft = container.querySelector<HTMLElement>(
      'aside[aria-label="Workspace navigation"]',
    );
    const main = screen.getByRole('main');
    const content = screen.getByRole('heading', {
      name: 'Agent',
    }).parentElement;
    expect(collapsedLeft?.style.width).toBe('0px');
    expect(main.style.gridColumn).toBe('2');
    expect(content?.style.alignItems).toBe('center');
    expect(content?.style.justifyContent).toBe('center');
    expect(
      screen.getByRole('button', { name: 'Show sidebar' }).parentElement?.style
        .left,
    ).toBe(`${TRAFFIC_LIGHT_RESERVE}px`);

    await user.click(screen.getByRole('button', { name: 'Hide AI history' }));

    const collapsedRight = container.querySelector<HTMLElement>(
      'aside[aria-label="AI history"]',
    );
    expect(collapsedRight?.style.width).toBe('0px');
    expect(
      screen.getByRole('button', { name: 'Show AI history' }),
    ).toBeTruthy();
    expect(screen.queryByText('Landing page exploration')).toBeNull();
    expect(main.style.gridColumn).toBe('2');
    expect(content?.style.alignItems).toBe('center');
    expect(content?.style.justifyContent).toBe('center');
  });

  it('resizes workspace navigation within app limits and persists its width', async () => {
    const user = userEvent.setup();
    render(<DashboardShell />);

    const left = screen.getByRole('complementary', {
      name: 'Workspace navigation',
    });
    const resizeHandle = within(left).getByRole('separator', {
      name: 'Resize panel',
    });
    resizeHandle.focus();

    await user.keyboard('{Home}');
    expect(left.style.width).toBe('180px');
    expect(resizeHandle.getAttribute('aria-valuenow')).toBe('180');

    await user.keyboard('{End}');
    expect(left.style.width).toBe('400px');
    expect(resizeHandle.getAttribute('aria-valuenow')).toBe('400');
    await waitFor(() => {
      expect(
        localStorage.getItem(
          `app-shell:${APP_SHELL_STORAGE_KEYS.workspaceLeftWidth}`,
        ),
      ).toBe('400');
    });
  });

  it('restores the resized workspace navigation width after collapse', async () => {
    const user = userEvent.setup();
    render(<DashboardShell />);

    const left = screen.getByRole('complementary', {
      name: 'Workspace navigation',
    });
    const resizeHandle = within(left).getByRole('separator', {
      name: 'Resize panel',
    });
    resizeHandle.focus();
    await user.keyboard('{End}');

    await user.click(screen.getByRole('button', { name: 'Hide sidebar' }));
    await user.click(screen.getByRole('button', { name: 'Show sidebar' }));

    expect(
      screen.getByRole('complementary', {
        name: 'Workspace navigation',
      }).style.width,
    ).toBe('400px');
  });

  it('persists dashboard collapse state separately from editor panels', async () => {
    const user = userEvent.setup();
    render(<DashboardShell />);

    await user.click(screen.getByRole('button', { name: 'Hide sidebar' }));
    await user.click(screen.getByRole('button', { name: 'Hide AI history' }));

    expect(
      localStorage.getItem(
        `app-shell:${APP_SHELL_STORAGE_KEYS.workspaceLeftCollapsed}`,
      ),
    ).toBe('true');
    expect(
      localStorage.getItem(
        `app-shell:${APP_SHELL_STORAGE_KEYS.workspaceRightCollapsed}`,
      ),
    ).toBe('true');
    expect(localStorage.getItem('editor:panel:sidebar:collapsed')).toBeNull();
    expect(localStorage.getItem('editor:panel:inspector:collapsed')).toBeNull();
  });

  it('does not render editor-only zoom controls', () => {
    render(<DashboardShell />);

    expect(
      screen.queryByRole('button', { name: /zoom|view options/i }),
    ).toBeNull();
  });
});
