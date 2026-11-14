import { cleanup, render, screen } from '@testing-library/react';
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
  it('uses the shared bar height by default and honors the dashboard height', () => {
    const view = render(<AppShell.TopBar aria-label='Top bar' />);
    expect(screen.getByRole('banner', { name: 'Top bar' }).style.height).toBe(
      `${APP_SHELL_BAR_HEIGHT}px`,
    );
    view.rerender(
      <AppShell.TopBar aria-label='Top bar' height={DASHBOARD_BAR_HEIGHT} />,
    );
    expect(screen.getByRole('banner', { name: 'Top bar' }).style.height).toBe(
      `${DASHBOARD_BAR_HEIGHT}px`,
    );
  });
  it('renders right-track content only while the panel is expanded', () => {
    const shell = (rightCollapsed: boolean) => (
      <ShellProvider rightCollapsed={rightCollapsed}>
        <AppShell.Main>
          <TestRightTrack>AI history</TestRightTrack>
        </AppShell.Main>
      </ShellProvider>
    );
    const { rerender } = render(shell(false));

    expect(
      screen.getByRole('complementary', { name: 'Right panel' }),
    ).toBeTruthy();
    expect(screen.getByText('AI history')).toBeTruthy();

    rerender(shell(true));

    expect(
      screen.queryByRole('complementary', { name: 'Right panel' }),
    ).toBeNull();
    expect(screen.queryByText('AI history')).toBeNull();
  });

  it('renders shared shell landmarks and lets Main compose a right track', () => {
    render(
      <ShellProvider>
        <AppShell.Frame aria-label='Workspace shell'>
          <ResizableLeftPanel>Navigation</ResizableLeftPanel>
          <AppShell.TopBar aria-label='Workspace titlebar'>
            Workspace controls
          </AppShell.TopBar>
          <AppShell.Main>
            <span>Workspace</span>
            <TestRightTrack>AI history</TestRightTrack>
          </AppShell.Main>
        </AppShell.Frame>
      </ShellProvider>,
    );

    expect(
      screen.getByRole('region', { name: 'Workspace shell' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('complementary', { name: 'Left panel' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('banner', {
        name: 'Workspace titlebar',
      }),
    ).toBeTruthy();
    const main = screen.getByRole('main');
    const right = screen.getByRole('complementary', {
      name: 'Right panel',
    });

    expect(main.contains(screen.getByText('Workspace'))).toBe(true);
    expect(main.contains(right)).toBe(true);
    expect(right.textContent).toBe('AI history');
  });

  it('makes the shared left panel keyboard-resizable within app limits', async () => {
    const user = userEvent.setup();
    render(
      <ShellProvider>
        <ResizableLeftPanel>Navigation</ResizableLeftPanel>
      </ShellProvider>,
    );

    expect(
      screen.getByRole('complementary', { name: 'Left panel' }),
    ).toBeTruthy();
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

  it('keeps the left panel surface flush with the window edge', () => {
    render(
      <ShellProvider>
        <ResizableLeftPanel>Navigation</ResizableLeftPanel>
      </ShellProvider>,
    );

    const panel = screen.getByRole('complementary', {
      name: 'Left panel',
    }) as HTMLElement;

    // A leading gap here sits OUTSIDE the panel's own surface, so the shell
    // background shows through it as a grey stripe. Content alignment is the
    // content root's job (LEFT_PANEL_CONTENT_INSET), not the panel box's.
    expect(panel.style.paddingLeft).toBe('');
    expect(panel.style.width).toBe(`${NAVIGATION_PANEL_DEFAULT_WIDTH}px`);
  });

  it('isolates its layers so overlays portaled to the page draw above it', () => {
    render(
      <ShellProvider>
        <AppShell.Frame aria-label='Isolated shell'>
          <AppShell.Main>Workspace</AppShell.Main>
        </AppShell.Frame>
      </ShellProvider>,
    );

    // The titlebar's tab strip sits above z-50 inside the shell; only an
    // isolated frame keeps it under a dialog portaled to <body>.
    expect(
      screen
        .getByRole('region', { name: 'Isolated shell' })
        .classList.contains('isolate'),
    ).toBe(true);
  });

  it('removes collapsed panel content and landmarks from the accessibility tree', () => {
    render(
      <ShellProvider leftCollapsed rightCollapsed>
        <AppShell.Frame aria-label='Collapsed shell'>
          <ResizableLeftPanel>Navigation</ResizableLeftPanel>
          <AppShell.Main>Workspace</AppShell.Main>
          <TestRightTrack>AI history</TestRightTrack>
          <TestRightOverlay>Inspector</TestRightOverlay>
        </AppShell.Frame>
      </ShellProvider>,
    );

    expect(
      screen.queryByRole('complementary', { name: 'Left panel' }),
    ).toBeNull();
    expect(
      screen.queryByRole('complementary', { name: 'Right panel' }),
    ).toBeNull();
    expect(
      screen.queryByRole('complementary', { name: 'Right overlay' }),
    ).toBeNull();
    expect(screen.queryByText('Navigation')).toBeNull();
    expect(screen.queryByText('AI history')).toBeNull();
    expect(screen.queryByText('Inspector')).toBeNull();
  });

  it('keeps a right overlay outside Main while a right track composes inside it', () => {
    render(
      <ShellProvider>
        <AppShell.Frame aria-label='Editor shell'>
          <AppShell.Main>
            Canvas
            <TestRightTrack>AI history</TestRightTrack>
          </AppShell.Main>
          <TestRightOverlay>Inspector</TestRightOverlay>
        </AppShell.Frame>
      </ShellProvider>,
    );

    const frame = screen.getByRole('region', { name: 'Editor shell' });
    const main = screen.getByRole('main');
    const track = screen.getByRole('complementary', {
      name: 'Right panel',
    });
    const overlay = screen.getByRole('complementary', {
      name: 'Right overlay',
    });

    expect(main.contains(track)).toBe(true);
    expect(main.contains(overlay)).toBe(false);
    expect(frame.contains(overlay)).toBe(true);
  });

  it('lets the floating surface shadow extend beyond a right overlay', () => {
    render(
      <ShellProvider>
        <TestRightOverlay>Inspector</TestRightOverlay>
      </ShellProvider>,
    );

    const overlay = screen.getByRole('complementary', {
      name: 'Right overlay',
    });

    expect(overlay.className).toContain('overflow-visible');
    expect(overlay.className).not.toContain('overflow-hidden');
  });
});

describe('AppShell work surface', () => {
  it('renders children in one identifiable work surface', () => {
    render(
      <AppShell.WorkSurface aria-label='Work surface'>
        <h2>Surface content</h2>
      </AppShell.WorkSurface>,
    );

    expect(screen.getByLabelText('Work surface')).toBeTruthy();
    expect(
      screen.getByRole('heading', { name: 'Surface content' }),
    ).toBeTruthy();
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

  it('routes expanded titlebar controls through injected actions', async () => {
    const user = userEvent.setup();
    const toggleLeft = vi.fn();
    const back = vi.fn();
    const forward = vi.fn();
    render(
      <ShellProvider toggleLeft={toggleLeft} back={back} forward={forward}>
        <AppShell.LeftPanel.Titlebar />
      </ShellProvider>,
    );

    const toolbar = screen.getByRole('toolbar', {
      name: 'Window navigation',
    });
    expect(toolbar.style.gap).toBe('6px');
    expect(
      toolbar.parentElement?.querySelector('[data-tauri-drag-region]'),
    ).not.toBeNull();

    await user.click(screen.getByRole('button', { name: 'Hide sidebar' }));
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await user.click(screen.getByRole('button', { name: 'Forward' }));

    expect(toggleLeft).toHaveBeenCalledOnce();
    expect(back).toHaveBeenCalledOnce();
    expect(forward).toHaveBeenCalledOnce();
  });

  it('points the left-sidebar control toward its next state', () => {
    const shell = (leftCollapsed: boolean) => (
      <ShellProvider leftCollapsed={leftCollapsed}>
        <AppShell.LeftPanel.Titlebar />
      </ShellProvider>
    );
    const { rerender } = render(shell(false));

    const hideSidebar = screen.getByRole('button', { name: 'Hide sidebar' });
    expect(
      hideSidebar.querySelector('path[d="M7.25 10L5.5 12L7.25 14"]'),
    ).not.toBeNull();

    rerender(shell(true));

    const showSidebar = screen.getByRole('button', { name: 'Show sidebar' });
    expect(
      showSidebar.querySelector('path[d="M5.5 10L7.25 12L5.5 14"]'),
    ).not.toBeNull();
  });

  it('uses the collapse glyph in the left workspace-panel toggle', () => {
    const toggle = (leftCollapsed: boolean) => (
      <ShellProvider leftCollapsed={leftCollapsed}>
        <AppShell.PanelToggle side='left' expandedLabel='Close Tokens' />
      </ShellProvider>
    );
    const { rerender } = render(toggle(false));

    const closeTokens = screen.getByRole('button', { name: 'Close Tokens' });
    expect(
      closeTokens.querySelector('path[d="M7.25 10L5.5 12L7.25 14"]'),
    ).not.toBeNull();

    rerender(toggle(true));

    const showSidebar = screen.getByRole('button', { name: 'Show sidebar' });
    expect(
      showSidebar.querySelector('path[d="M5.5 10L7.25 12L5.5 14"]'),
    ).not.toBeNull();
  });

  it('renders fixed titlebar controls only while the left panel is collapsed', () => {
    const shell = (leftCollapsed: boolean) => (
      <ShellProvider leftCollapsed={leftCollapsed}>
        <AppShell.LeftPanel.CollapsedControls />
      </ShellProvider>
    );
    const { rerender } = render(shell(false));

    expect(screen.queryByRole('button', { name: 'Hide sidebar' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Forward' })).toBeNull();

    rerender(shell(true));

    expect(screen.getByRole('button', { name: 'Show sidebar' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Forward' })).toBeTruthy();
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
