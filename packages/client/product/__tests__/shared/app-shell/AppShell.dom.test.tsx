import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AppShell,
  APP_SHELL_BAR_HEIGHT,
  DASHBOARD_BAR_HEIGHT,
  APP_SHELL_STORAGE_KEYS,
  NAVIGATION_PANEL_DEFAULT_WIDTH,
  appShellStorage,
  type AppShellContextValue,
  useAppShellLeftPanelController,
} from '@/shared/app-shell';
import { Panel, usePanelController } from '@/shared/panel';

function ShellProvider({
  children,
  leftCollapsed = false,
  rightCollapsed = false,
  toggleLeft = vi.fn(),
  toggleRight = vi.fn(),
  back = vi.fn(),
  forward = vi.fn(),
}: {
  children: ReactNode;
  leftCollapsed?: boolean;
  rightCollapsed?: boolean;
  toggleLeft?: () => void;
  toggleRight?: () => void;
  back?: () => void;
  forward?: () => void;
}) {
  const value: AppShellContextValue = {
    state: { leftCollapsed, rightCollapsed },
    actions: { toggleLeft, toggleRight, back, forward },
    meta: {},
  };

  return <AppShell.Provider {...value}>{children}</AppShell.Provider>;
}

function StatefulRightPanel() {
  const panel = usePanelController({
    side: 'right',
    defaultSize: 312,
    offset: 6,
    topOffset: 42,
  });
  const value: AppShellContextValue = {
    state: {
      leftCollapsed: false,
      rightCollapsed: panel.state.collapsed,
    },
    actions: {
      toggleLeft: () => undefined,
      toggleRight: panel.actions.toggle,
      back: () => undefined,
      forward: () => undefined,
    },
    meta: {},
  };

  return (
    <AppShell.Provider {...value}>
      <AppShell.PanelToggle side='right' />
      <Panel.Provider {...panel}>
        <AppShell.RightPanel.Track>
          <AppShell.RightPanel.Surface>AI history</AppShell.RightPanel.Surface>
        </AppShell.RightPanel.Track>
      </Panel.Provider>
    </AppShell.Provider>
  );
}

function TestRightTrack({ children }: { children: ReactNode }) {
  const panel = usePanelController({
    side: 'right',
    defaultSize: 312,
    offset: 6,
    topOffset: 42,
  });
  return (
    <Panel.Provider {...panel}>
      <AppShell.RightPanel.Track>
        <AppShell.RightPanel.Surface>{children}</AppShell.RightPanel.Surface>
      </AppShell.RightPanel.Track>
    </Panel.Provider>
  );
}

function TestRightOverlay({ children }: { children: ReactNode }) {
  const panel = usePanelController({
    side: 'right',
    defaultSize: 264,
    offset: 12,
    topOffset: 84,
  });
  return (
    <Panel.Provider {...panel}>
      <AppShell.RightPanel.Overlay>
        <AppShell.RightPanel.Surface>{children}</AppShell.RightPanel.Surface>
      </AppShell.RightPanel.Overlay>
    </Panel.Provider>
  );
}

function ResizableLeftPanel({ children }: { children: ReactNode }) {
  const panel = useAppShellLeftPanelController();

  return (
    <Panel.Provider {...panel}>
      <AppShell.LeftPanel>{children}</AppShell.LeftPanel>
    </Panel.Provider>
  );
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

describe('AppShell geometry', () => {
  it('composes the titlebar, main track, and overlay and removes collapsed panel content', () => {
    const shell = (collapsed: boolean, height?: number) => (
      <ShellProvider leftCollapsed={collapsed} rightCollapsed={collapsed}>
        <AppShell.Frame aria-label='Workspace shell'>
          <ResizableLeftPanel>Navigation</ResizableLeftPanel>
          <AppShell.TopBar aria-label='Workspace titlebar' height={height}>
            Workspace controls
          </AppShell.TopBar>
          <AppShell.Main>
            <span>Workspace</span>
            <TestRightTrack>AI history</TestRightTrack>
          </AppShell.Main>
          <TestRightOverlay>Inspector</TestRightOverlay>
        </AppShell.Frame>
      </ShellProvider>
    );
    const { rerender } = render(shell(false));
    const frame = screen.getByRole('region', { name: 'Workspace shell' });
    const titlebar = screen.getByRole('banner', { name: 'Workspace titlebar' });
    const main = within(frame).getByRole('main');
    const panel = within(main).getByRole('complementary', {
      name: 'Right panel',
    });
    const overlay = within(frame).getByRole('complementary', {
      name: 'Right overlay',
    });
    const surfaces = panel.querySelectorAll(
      '[data-app-shell-right-panel-surface]',
    );

    expect(frame.classList.contains('isolate')).toBe(true);
    expect(titlebar.style.height).toBe(`${APP_SHELL_BAR_HEIGHT}px`);
    expect(
      within(frame).getByRole('complementary', { name: 'Left panel' }),
    ).toBeTruthy();
    expect(within(main).getByText('Workspace')).toBeTruthy();
    expect(surfaces).toHaveLength(1);
    expect(surfaces[0]?.contains(screen.getByText('AI history'))).toBe(true);
    expect(surfaces[0]?.classList.contains('h-full')).toBe(true);
    expect(main.contains(overlay)).toBe(false);
    expect(overlay.classList.contains('overflow-visible')).toBe(true);
    expect(overlay.classList.contains('overflow-hidden')).toBe(false);

    rerender(shell(true, DASHBOARD_BAR_HEIGHT));
    expect(titlebar.style.height).toBe(`${DASHBOARD_BAR_HEIGHT}px`);
    for (const name of ['Left panel', 'Right panel', 'Right overlay']) {
      expect(screen.queryByRole('complementary', { name })).toBeNull();
    }
    for (const content of ['Navigation', 'AI history', 'Inspector']) {
      expect(screen.queryByText(content)).toBeNull();
    }
  });

  it('makes the shared left panel keyboard-resizable within app limits', async () => {
    const user = userEvent.setup();
    render(
      <ShellProvider>
        <ResizableLeftPanel>Navigation</ResizableLeftPanel>
      </ShellProvider>,
    );

    const panel = screen.getByRole('complementary', { name: 'Left panel' });
    // Space belongs inside the surface. An outer gap exposes the shell behind it.
    expect(panel.style.paddingLeft).toBe('');
    expect(panel.style.width).toBe(`${NAVIGATION_PANEL_DEFAULT_WIDTH}px`);
    const handles = screen.getAllByRole('separator', { name: 'Resize panel' });
    expect(handles).toHaveLength(1);
    const handle = handles[0];

    expect(handle?.getAttribute('aria-valuemin')).toBe('180');
    expect(handle?.getAttribute('aria-valuemax')).toBe('400');
    expect(handle?.getAttribute('aria-valuenow')).toBe(
      String(NAVIGATION_PANEL_DEFAULT_WIDTH),
    );

    handle?.focus();
    await user.keyboard('{End}');

    expect(handle?.getAttribute('aria-valuenow')).toBe('400');
  });
});

describe('AppShell controls', () => {
  it('updates the right panel and toggle name through accessible clicks', async () => {
    const user = userEvent.setup();
    render(<StatefulRightPanel />);

    await user.click(screen.getByRole('button', { name: 'Hide right panel' }));

    expect(
      screen.getByRole('button', { name: 'Show right panel' }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('complementary', { name: 'Right panel' }),
    ).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Show right panel' }));

    expect(
      screen.getByRole('button', { name: 'Hide right panel' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('complementary', { name: 'Right panel' }),
    ).toBeTruthy();
  });

  it('hands sidebar navigation from the titlebar to the fixed controls on collapse', async () => {
    const user = userEvent.setup();
    const toggleLeft = vi.fn();
    const back = vi.fn();
    const forward = vi.fn();
    const shell = (leftCollapsed: boolean) => (
      <ShellProvider
        leftCollapsed={leftCollapsed}
        toggleLeft={toggleLeft}
        back={back}
        forward={forward}
      >
        <div aria-label='Expanded controls'>
          <AppShell.LeftPanel.Titlebar />
        </div>
        <div aria-label='Fixed controls'>
          <AppShell.LeftPanel.CollapsedControls />
        </div>
        <div aria-label='Workspace toggle'>
          <AppShell.PanelToggle side='left' expandedLabel='Close Tokens' />
        </div>
      </ShellProvider>
    );
    const { rerender } = render(shell(false));
    const expanded = within(screen.getByLabelText('Expanded controls'));
    const fixed = within(screen.getByLabelText('Fixed controls'));
    const workspace = within(screen.getByLabelText('Workspace toggle'));
    const toolbar = expanded.getByRole('toolbar', {
      name: 'Window navigation',
    });
    const hideSidebar = expanded.getByRole('button', { name: 'Hide sidebar' });
    const closeTokens = workspace.getByRole('button', { name: 'Close Tokens' });
    const collapseGlyph = 'path[d="M7.25 10L5.5 12L7.25 14"]';
    const expandGlyph = 'path[d="M5.5 10L7.25 12L5.5 14"]';

    expect(toolbar.style.gap).toBe('6px');
    expect(
      toolbar.parentElement?.querySelector('[data-tauri-drag-region]'),
    ).not.toBeNull();
    expect(hideSidebar.querySelector(collapseGlyph)).not.toBeNull();
    expect(closeTokens.querySelector(collapseGlyph)).not.toBeNull();
    expect(fixed.queryAllByRole('button')).toEqual([]);
    await user.click(hideSidebar);
    await user.click(expanded.getByRole('button', { name: 'Back' }));
    await user.click(expanded.getByRole('button', { name: 'Forward' }));
    expect(toggleLeft).toHaveBeenCalledOnce();
    expect(back).toHaveBeenCalledOnce();
    expect(forward).toHaveBeenCalledOnce();

    rerender(shell(true));
    expect(
      expanded
        .getByRole('button', { name: 'Show sidebar' })
        .querySelector(expandGlyph),
    ).not.toBeNull();
    expect(
      workspace
        .getByRole('button', { name: 'Show sidebar' })
        .querySelector(expandGlyph),
    ).not.toBeNull();
    expect(fixed.getByRole('button', { name: 'Show sidebar' })).toBeTruthy();
    expect(fixed.getByRole('button', { name: 'Back' })).toBeTruthy();
    expect(fixed.getByRole('button', { name: 'Forward' })).toBeTruthy();
  });
});

describe('app shell persistence', () => {
  it('keeps dashboard shell preferences in the app-shell namespace', () => {
    appShellStorage.set(APP_SHELL_STORAGE_KEYS.workspaceRightCollapsed, true);

    expect(localStorage.getItem('app-shell:workspace:right:collapsed')).toBe(
      'true',
    );
    expect(localStorage.getItem('editor:panel:inspector:collapsed')).toBeNull();
    expect(
      appShellStorage.get(
        APP_SHELL_STORAGE_KEYS.workspaceRightCollapsed,
        false,
      ),
    ).toBe(true);
  });
});
