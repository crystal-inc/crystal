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
import { WorkspacePageHeader } from '@/features/workspace-dashboard/shell/WorkspacePageHeader';
import {
  APP_SHELL_BAR_HEIGHT,
  APP_SHELL_STORAGE_KEYS,
  AppShell,
  RIGHT_CONTROLS_TOP,
  RIGHT_PANEL_OFFSET,
  RIGHT_PANEL_WIDTH,
  SIDEBAR_WIDTH,
  TRAFFIC_LIGHT_RESERVE,
  WORK_SURFACE_GUTTER,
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
      <section
        aria-labelledby='agent-page-title'
        className='flex h-full min-h-0 w-full flex-col'
      >
        <WorkspacePageHeader>
          <h1 id='agent-page-title'>Agent</h1>
        </WorkspacePageHeader>
        <div className='min-h-0 flex-1 overflow-y-auto'>Agent content</div>
      </section>
    </WorkspaceAppShell>
  );
}

describe('WorkspaceAppShell', () => {
  it('fills Main with one shared frame whose interactive work surface owns the light theme', () => {
    const { container } = render(<DashboardShell />);

    const shell = screen.getByRole('region', { name: 'Workspace dashboard' });
    const main = screen.getByRole('main');
    const frames = main.querySelectorAll<HTMLElement>(
      '[data-work-surface-frame]',
    );
    const frame = frames[0];
    const innerSurface = frame?.querySelector<HTMLElement>(
      ':scope > [data-work-surface-frame-surface]',
    );
    const mainSurface = innerSurface?.querySelector<HTMLElement>(
      ':scope > [data-work-surface]',
    );
    const left = screen.getByRole('complementary', {
      name: 'Workspace navigation',
    });
    const right = screen.getByRole('complementary', { name: 'AI history' });
    const rightSurface = right.querySelector<HTMLElement>(
      '[data-work-surface]',
    );

    expect(frames).toHaveLength(1);
    expect(frame?.parentElement).toBe(main);
    expect(frame?.classList.contains('flex-1')).toBe(true);
    expect(innerSurface?.parentElement).toBe(frame);
    expect(mainSurface?.parentElement).toBe(innerSurface);
    expect(mainSurface).not.toBeNull();
    expect(mainSurface && getComputedStyle(mainSurface).backgroundColor).toBe(
      'rgb(252, 252, 252)',
    );
    expect(mainSurface?.style.colorScheme).toBe('light');
    expect(mainSurface?.classList.contains('flex-1')).toBe(true);
    expect(mainSurface?.classList.contains('w-full')).toBe(true);
    expect(mainSurface && getComputedStyle(mainSurface).pointerEvents).toBe(
      'auto',
    );
    expect(mainSurface?.style.borderRadius).toBe('');
    expect(mainSurface?.style.boxShadow).toBe('');
    expect(innerSurface?.style.right).toBe(`${WORK_SURFACE_GUTTER}px`);
    expect(innerSurface?.style.bottom).toBe(`${WORK_SURFACE_GUTTER}px`);
    expect(innerSurface?.style.boxShadow).toBe('var(--app-surface-shadow)');

    expect(rightSurface).not.toBeNull();
    expect(rightSurface?.parentElement).toBe(right);
    expect(rightSurface && getComputedStyle(rightSurface).backgroundColor).toBe(
      'rgb(252, 252, 252)',
    );
    expect(rightSurface?.style.backgroundColor).toBe(
      mainSurface?.style.backgroundColor,
    );
    expect(right.style.gridRow).toBe('2');
    expect(right.querySelector('[data-tauri-drag-region]')).toBeNull();

    expect(shell.matches('[data-work-surface]')).toBe(false);
    expect(left.matches('[data-work-surface]')).toBe(false);
    expect(right.matches('[data-work-surface]')).toBe(false);
    expect(
      container.querySelectorAll('[data-work-surface-frame]'),
    ).toHaveLength(1);
  });

  it('aligns the two shell bars, history toggle, and floating panel to shared metrics', () => {
    render(<DashboardShell />);

    const shell = screen.getByRole('region', { name: 'Workspace dashboard' });
    const left = screen.getByRole('complementary', {
      name: 'Workspace navigation',
    });
    const titlebar = screen.getByRole('banner', {
      name: 'Workspace titlebar',
    });
    const main = screen.getByRole('main');
    const pageTitle = screen.getByRole('heading', {
      level: 1,
      name: 'Agent',
    });
    const pageHeader = pageTitle.closest('header');
    const right = screen.getByRole('complementary', { name: 'AI history' });
    const historyToggle = screen.getByRole('button', {
      name: 'Hide AI history',
    });
    const rightControls = historyToggle.parentElement;
    const historyHeading = screen.getByRole('heading', {
      level: 2,
      name: 'AI history',
    });

    expect(shell.style.gridTemplateColumns).toBe('auto minmax(0, 1fr) auto');
    expect(shell.style.gridTemplateRows).toBe(
      `${APP_SHELL_BAR_HEIGHT}px minmax(0, 1fr)`,
    );
    expect(left.style.width).toBe(`${SIDEBAR_WIDTH}px`);
    expect(left.style.gridColumn).toBe('1');
    expect(titlebar.style.height).toBe(`${APP_SHELL_BAR_HEIGHT}px`);
    expect(main.style.gridColumn).toBe('2');
    expect(pageHeader?.style.height).toBe(`${APP_SHELL_BAR_HEIGHT}px`);
    expect(pageHeader?.parentElement?.parentElement).toBe(
      main.querySelector('[data-work-surface]'),
    );

    expect(rightControls?.style.top).toBe(`${RIGHT_CONTROLS_TOP}px`);
    expect(rightControls?.style.right).toBe(`${RIGHT_PANEL_OFFSET}px`);
    expect(rightControls?.children).toHaveLength(1);
    expect(rightControls?.firstElementChild).toBe(historyToggle);
    expect(rightControls?.contains(historyHeading)).toBe(false);
    expect(pageHeader?.contains(historyHeading)).toBe(false);

    const panel = within(right).getByRole('separator').parentElement;
    expect(panel?.style.width).toBe(`${RIGHT_PANEL_WIDTH}px`);
    expect(right.style.width).toBe(
      `${Number.parseFloat(panel?.style.width ?? '0') + Number.parseFloat(panel?.style.right ?? '0')}px`,
    );
    expect(right.style.gridColumn).toBe('3');
    expect(right.style.gridRow).toBe('2');
    expect(panel?.style.position).toBe('absolute');
    expect(panel?.style.top).toBe(`${APP_SHELL_BAR_HEIGHT}px`);
    expect(panel?.style.right).toBe(`${RIGHT_PANEL_OFFSET}px`);
    expect(panel?.style.bottom).toBe(`${RIGHT_PANEL_OFFSET}px`);
    expect(
      APP_SHELL_BAR_HEIGHT + Number.parseFloat(panel?.style.top ?? '0'),
    ).toBe(APP_SHELL_BAR_HEIGHT * 2);
    expect(panel?.contains(historyHeading)).toBe(true);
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

    const resizedAriaWidth = Number(resizeHandle.getAttribute('aria-valuenow'));
    const resizedPanelWidth = Number.parseFloat(panel.style.width);

    expect(resizedPanelWidth).toBe(resizedAriaWidth);
    expect(Number.parseFloat(right.style.width)).toBe(
      resizedPanelWidth + RIGHT_PANEL_OFFSET,
    );
  });

  it('adds only the shared left gutter when navigation collapses', async () => {
    const user = userEvent.setup();
    const { container } = render(<DashboardShell />);

    const main = screen.getByRole('main');
    const frame = main.querySelector<HTMLElement>('[data-work-surface-frame]');
    const innerSurface = main.querySelector<HTMLElement>(
      '[data-work-surface-frame-surface]',
    );

    expect(innerSurface?.style.left).toBe('0px');
    expect(
      frame?.querySelector('[data-work-surface-decoration="gutter-left"]'),
    ).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Hide sidebar' }));

    const collapsedLeft = container.querySelector<HTMLElement>(
      'aside[aria-label="Workspace navigation"]',
    );
    expect(collapsedLeft?.style.width).toBe('0px');
    expect(main.style.gridColumn).toBe('2');
    expect(innerSurface?.style.left).toBe(`${WORK_SURFACE_GUTTER}px`);
    expect(
      frame?.querySelector<HTMLElement>(
        '[data-work-surface-decoration="gutter-left"]',
      )?.style.width,
    ).toBe(`${WORK_SURFACE_GUTTER}px`);
    expect(
      screen.getByRole('button', { name: 'Show sidebar' }).parentElement?.style
        .left,
    ).toBe(`${TRAFFIC_LIGHT_RESERVE}px`);
  });

  it('keeps the page header and history toggle mounted when history collapses', async () => {
    const user = userEvent.setup();
    const { container } = render(<DashboardShell />);
    const pageHeader = screen
      .getByRole('heading', {
        level: 1,
        name: 'Agent',
      })
      .closest('header');

    await user.click(screen.getByRole('button', { name: 'Hide AI history' }));

    const collapsedRight = container.querySelector<HTMLElement>(
      'aside[aria-label="AI history"]',
    );
    expect(collapsedRight?.style.width).toBe('0px');
    expect(
      screen.getByRole('button', { name: 'Show AI history' }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole('heading', { level: 1, name: 'Agent' })
        .closest('header'),
    ).toBe(pageHeader);
    expect(
      screen.queryByRole('complementary', { name: 'AI history' }),
    ).toBeNull();
    expect(screen.queryByRole('heading', { name: 'AI history' })).toBeNull();
    expect(screen.queryByText('Landing page exploration')).toBeNull();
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
